# Milestone 223 — Implementation Plan (Phase 2)

> **Milestone:** **Milestone 223 — Flagship Unified D&D 3.5e Living-World Campaign** (`docs/MILESTONES.md:2961–2966`, Tasks `223.1`–`223.4`)
> **Host Campaign:** `public/data/campaigns/realms-of-shroudgarde/` (upgraded in place; `dnd35e-crypt` untouched)
> **Confirmed Research Baseline:** `docs/research_notes.md` (Gate 1 Approved)

---

## 1. Phase 2 Checklist (AGENTS.md Mandate)

- [x] **Re-Evaluate Generalizations Against Concrete Design** (Section 2)
- [x] **SPOC & Reuse Table + Old-Brain Eviction** (Section 3)
- [x] **Declarative Purity & Canonical Schema Audit** (Section 4)
- [x] **Cascading Effects & Dependency Check** (Section 5)
- [x] **Authentic Live-Pipeline Test Strategy** (Section 6)
- [x] **Task-Specific Planning Considerations *(Self-Extending)*** (Section 7)
- [x] **Concrete Step-by-Step Implementation & Code/JSON Snippets** (Section 8)

---

## 2. Re-Evaluation of Console Generalizations Against Concrete Design

Every Tier 1 Console extension approved at Gate 1 has been stress-tested against exact Zod schemas, Ring-2 worker serialization boundaries, `lint:arch` layering, and existing campaign fixtures.

| Generalization | Concrete Code-Level Verdict | Reuse Contract | Explicit Non-Goals (Where We Stop) |
| --- | --- | --- | --- |
| **1. `MacroWorldConfigSchema.authoredSites` & `civilizedFactionIds`** (`src/types/campaign/meta.ts`, `src/types/macro_world.types.ts`, `src/map/worldgen_continent.ts`, `src/systems/macro/macro_world.system.ts`) | **Keep & Implement.** Cleanly extends `MacroSimCampaignContext.sitePresets` (already serializable JSON passed into `legends_worldgen.worker.ts`) with optional `name`, `archetype`, `factionId`, `status`, `preferredBiomes`, `requireCoast`, and `initialPopulation`/`initialProsperity`/`initialGarrison`. Any campaign (Classic, 3.5e, or user mod) can author culturally distinct biome-anchored settlements without hardcoding coordinates or writing TS. | Campaigns bind `areaId -> siteId` in `areaSiteBindings` (or `area.macroSiteId`) and declare optional `authoredSites[siteId]` in `rules.json`. `worldgen_continent.ts` places authored sites *first* using biome/coast scoring and deterministic seed tie-breaking, then fills remaining procedural sites from `civilizedFactionIds` (defaulting to non-raider, non-`'player'` factions). | **No** hardcoded `(x, y)` map grids, **no** manual river/road geometry authoring, and **no** mutation of existing campaigns (`default`, `shroudgarde`, `dnd35e-crypt`) that omit `authoredSites` — when omitted, worldgen output stays byte-for-byte compatible. |
| **2. Unified Deity Registry SPOC (`resolveDeityDefinition`, `resolveAllDeities`, `resolveMergedDeitiesForCampaign`)** (`src/types/ruleset.types.ts`, `src/rulesets/dnd35e/dnd35e_ruleset.ts`, `src/systems/religion.system.ts`, `src/systems/religion/clergy_rites.ts`, `src/systems/ending/end_condition.system.ts`, `src/rendering/ui/ui_utils.ts`, `src/rendering/ui/editor/workbenches/DeityLawWorkbench.tsx`, `src/editor/campaign_validator.ts`) | **Keep & Implement.** Mirrors the exact proven pattern of `resolveMergedSettlementCategoriesForCampaign` and `resolveMergedDemographicProfilesForCampaign` in `src/systems/macro/settlement_registry.ts:97–120`. Eliminates the 4-way split where runtime religion knew ruleset deities but endings, editor UI, dropdowns, and validator only saw `campaign.deities`. | `RulesetContract.resolveAllDeities?(state)` returns ruleset-authored deities; `resolveAllDeities(state)` and `resolveMergedDeitiesForCampaign(campaign)` overlay `campaign.deities` on top (campaign overrides ruleset). `DeityLawWorkbench` displays ruleset deities read-only with a one-click **"Override in Campaign"** copy action (never mutates ruleset JSON). | **No** automatic copying of all 37 ruleset deities into campaign JSON files (keeps saves & campaign files lean). **No** ruleset-ID branching in `DeityLawWorkbench.tsx` or `ui_utils.ts` (strict IoC via `RulesetContract`). |
| **3. `resolveActorPrimarySettlement` SPOC** (`src/systems/labor/settlement.system.ts`, `src/systems/trigger/ending_predicates.ts`, `src/systems/ending/end_condition.system.ts`) | **Keep & Implement.** Tiny 12-line pure helper in `settlement.system.ts` unifying how homestead rank and legacy summaries find an actor's home settlement even when the player finishes a quest in a distant dungeon. | Precedence: (1) explicit `explicitAreaId` if provided, (2) `household.homeAreaId` for `actorId`, (3) any settlement where `ownerEntityId === actorId`, (4) `state.currentAreaId` settlement. | **No** multi-settlement aggregation or taxation math inside this helper (strictly resolves the actor's primary settlement record). |
| **4. `LawProfileDefinitionSchema.contrabandItemTags` (All 3 Enforcement Levels + Generic Item Concealment Bypass)** (`src/types/campaign/social.ts`, `src/constants/protocol_keys.constants.ts`, `src/constants/macro_world.constants.ts`, `src/constants/social.constants.ts`, `src/systems/crime.system.ts`, `src/utils/trade.ts`, `src/systems/shop.system.ts`, `src/rendering/ui/modals/TradeModal.tsx`, `src/types/trigger.types.ts`, `src/systems/trigger/social_consequences.ts`) | **Keep & Implement.** Pure tag-driven Console primitive. Jurisdictions declare banned item tags (`contrabandItemTags`), merchants declare fence status (`role:fence`, `black_market`), and spells/items/glamers declare concealment or tag suppression via existing `ItemComponent.itemOverlays[].grantedTags` and `PropertyOverlayComponent`. | **Item Tag SPOC:** `collectEffectiveItemTags(state, itemEntityId, itemDef)` unions template `tags`, `TagsComponent.tags`, `ItemComponent.itemOverlays[].grantedTags`, and `PropertyOverlayComponent.grantedTags` (minus `suppressedTags`). **Concealment vs. Senses:** `isItemConcealedFromInspector(state, itemTags, inspectorId, mode)` honors `invisible`/`concealed:visual` (pierced by `senses:see_invisibility` / `senses:true_seeing`), `concealed:extradimensional`/`concealed:physical` (pierced by `senses:detect_magic` / `senses:true_seeing`), and `concealed:absolute`. **L1:** `confiscateJurisdictionItems` seizes `'stolen'` + contraband on `pay_fine`/`serve_jail` (skipping extradimensional/absolute concealment; bribe skips seizure). **L2:** `evaluateMerchantBuybackEligibility` rejects contraband with `MerchantBuybackRejectionReason.ContrabandRefused` unless fence or suppressed tag. **L3:** `inspectActorForContraband` rolls Sleight of Hand/Bluff vs. guard Spot/Search on non-concealed contraband and files an `act:contraband` warrant; exposed via `inspect_contraband` consequence. | **No** automatic per-step AI guard search loop (avoids turn-loop spam & fuzzer lockups; inspections fire cleanly from gate/customs dialogue or explicit area triggers). **No** hardcoded spell IDs or item IDs in crime/trade code. |
| **5. Dual Creature-or-Item Spell Sub-Targeting (`SubTargetRef` `'entity'` + `item_overlay.allowCreatureTarget` + `invisibility.json`)** (`src/types/game-state.types.ts`, `src/rendering/ui/modals/SubTargetPickerModal.tsx`, `src/rulesets/dnd35e/types/system/spell_system.types.ts`, `src/rulesets/dnd35e/magic/spell_subtarget.ts`, `src/rulesets/dnd35e/magic/spell_cast_effects.ts`, `public/data/rulesets/dnd35e/spells/invisibility.json`) | **Keep & Implement.** Generalizes D&D 3.5e's "creature or object touched" targeting without breaking creature-only defaults or hardcoding spell IDs. Adds `'item'` filter (carried/equipped items only, excluding natural weapon limbs) to `DnD35SubTargetFilterSchema` and `allowCreatureTarget?: boolean` to `item_overlay` units. | When `allowCreatureTarget: true` on a spell that also has a creature `effectBundle`, `collectDnD35eSpellSubTargetCandidates` prepends `{ kind: 'entity', entityId }` (the creature itself, preserving AI/Enter defaults) followed by eligible carried/equipped items. Selecting an item executes only the `item_overlay` unit (attaching `ItemOverlayEntry.grantedTags` onto the item); selecting the creature (or omitting `subTarget`) executes only the creature `effectBundle`. | **No** separate ground-object entity targeting pipeline (covers held/carried/equipped inventory items cleanly via existing `SubTargetPickerModal` + `ItemComponent.itemOverlays`). **No** breaking changes to existing `invisibility` creature-cast tests. |

---

## 3. SPOC & Reuse Table (Plus Old-Brain Eviction)

> **Execution Order:** All Step 1 SPOC units and Old-Brain Evictions are implemented and type-checked **before** authoring campaign content or tests.

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented (Old-Brain Eviction) |
| --- | --- | --- | --- |
| Single Deity Lookup | `resolveDeityDefinition(state, deityId)` in `src/systems/religion.system.ts:121` (**Reuse**) | `religion.system.ts`, `clergy_rites.ts`, `end_condition.system.ts:209`, `apply.system.ts`, `opinion_calculator.ts`, `deceased_soul_dialogue.ts` | **Evict** duplicate `resolveDeityDefinition` in `src/systems/religion/clergy_rites.ts:67` (re-export or import from `../religion.system.ts`) and **replace** direct `state.campaign.deities[id]` lookup in `src/systems/ending/end_condition.system.ts:209`. |
| Merged Pantheon Lookup | `resolveAllDeities(state)` & `resolveMergedDeitiesForCampaign(campaign)` in `src/systems/religion.system.ts` (**Create**, backed by new `RulesetContract.resolveAllDeities?`) | `DeityLawWorkbench.tsx`, `src/rendering/ui/ui_utils.ts:183`, `src/editor/campaign_validator.ts:826` | Eliminates invisible ruleset deities in editor pickers, `DeityLawWorkbench`, and validator cross-reference checks (`deityId` in altars/NPCs/end conditions). |
| Actor's Primary Settlement | `resolveActorPrimarySettlement(state, actorId, explicitAreaId?)` in `src/systems/labor/settlement.system.ts` (**Create**) | `src/systems/trigger/ending_predicates.ts:65` (`homestead_rank`), `src/systems/ending/end_condition.system.ts:197` (`buildLegacySummary`) | Eliminates divergence where `homestead_rank` only checked `state.currentAreaId` while `buildLegacySummary` checked `household.homeAreaId`. |
| Effective Item Tag & Concealment Projection | `collectEffectiveItemTags(state, itemEntityId, itemDef)` & `isItemConcealedFromInspector(state, effectiveTags, inspectorId, mode)` in `src/systems/crime.system.ts` (**Create**) | `confiscateJurisdictionItems` (L1), `evaluateMerchantBuybackEligibility` (L2), `inspectActorForContraband` (L3) | **Evict** narrow `isStolenTaggedItem` (`crime.system.ts:406`) that ignored `ItemComponent.itemOverlays[].grantedTags` and `PropertyOverlayComponent.grantedTags`/`suppressedTags`. |
| Jurisdictional Item Seizure (L1 Contraband) | `confiscateJurisdictionItems(state, actorId, lawProfile)` + `getMatchedContrabandTags(state, itemEntityId, itemDef, lawProfile)` in `src/systems/crime.system.ts` (**Extend**) | `resolveGuardBountySettlement` (`pay_fine` & `serve_jail`), `evaluateMerchantBuybackEligibility` (L2), `inspectActorForContraband` (L3) | **Evict** narrow `confiscateTaggedStolenItems` (stolen-only) so stolen + contraband matching uses one canonical effective-tag & concealment check. |
| Lawful Merchant Buyback Check (L2 Contraband) | `evaluateMerchantBuybackEligibility(state, shopEntityId, itemDef, effectiveSellPrice, sellerId?, itemEntityId?)` in `src/utils/trade.ts:196` (**Extend**) | `src/systems/shop.system.ts:229`, `src/rendering/ui/modals/TradeModal.tsx:233` | Single check shared by runtime sell validation and UI button disable/tooltip (`Contraband` label via exhaustive `formatBuybackRejectionLabel`), honoring `suppressedTags` masking and `role:fence`. |
| Guard Smuggling / Contraband Inspection (L3 Contraband) | `inspectActorForContraband(state, actorId, guardId, options?)` in `src/systems/crime.system.ts` (**Create**) | `social_consequences.ts` (`inspect_contraband` handler), customs/gate guard dialogues, tests | Prevents ad-hoc dialogue `skill_check` hacks that bypass `contrabandItemTags`, item concealment vs. guard senses, disguise/alias bounty isolation, or `recordCrimeBounty`. |
| Dual Creature-or-Item Spell Sub-Targeting | `collectDnD35eSpellSubTargetCandidates` (`spell_subtarget.ts`) + `applyResolvedSpellEffectsToTarget` (`spell_cast_effects.ts`) (**Extend**) | `SubTargetPickerModal.tsx`, `invisibility.json`, any future "creature or object touched" spell | Eliminates need to split one SRD spell into duplicate `invisibility` / `invisibility_object` spell IDs or hardcode spell IDs in targeting/crime systems. |
| Biome-Aware Authored Site Placement | `generateContinentalMacroWorld` (`src/map/worldgen_continent.ts`) fed by `buildMacroSimContext` (`src/systems/macro/macro_world.system.ts`) (**Extend**) | `simulateWorldLegendsAsync`, `generateLegendsWorldSync`, `legends_worldgen.worker.ts` | Replaces round-robin site naming, random faction assignment (including `'player'`/`'beasts'`), and biome-blind placement for authored campaign settlements. |

---

## 4. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| Placing 6 culturally distinct settlements on matching biomes (coastal port on coast, dwarf hold in mountains, elven enclave in forest) | `if (campaign.id === 'realms-of-shroudgarde') placeDwarfHoldOnMountain()` in `worldgen_continent.ts` | `MacroWorldConfigSchema.authoredSites[siteId]` (`name`, `archetype`, `factionId`, `status`, `preferredBiomes`, `requireCoast`, `settlementCategoryId`, `demographicProfileId`, `initialPopulation`, `initialProsperity`, `initialGarrison`) + `civilizedFactionIds` in `rules.json` | **Yes.** Any mod author defines biome-anchored settlements purely in `rules.json`. |
| Regional contraband laws, black-market fences & magical smuggling bypass | `if (itemId === 'poison_vial' && !hasSpell(item, 'invisibility')) blockSell()` | `LawProfileDefinitionSchema.contrabandItemTags` + merchant `role:fence`/`black_market` tags + `CONSOLE_CONCEALMENT_TAG` (`invisible`, `concealed:visual`, `concealed:extradimensional`, `concealed:physical`, `concealed:absolute`) evaluated against guard sense tags (`senses:see_invisibility`, `senses:detect_magic`, `senses:true_seeing`) + `PropertyOverlayComponent.suppressedTags` | **Yes.** Any spell, enchantment, glamer, or container that grants concealment tags or suppresses contraband tags automatically interacts with crime & trade without touching TS. |
| Casting *Invisibility* on either a creature or a carried object | Hardcoding `if (spell.id === 'invisibility')` in targeting & casting | Generic `item_overlay.allowCreatureTarget: true` + `targetItemFilter: "item"` on `invisibility.json` + `SubTargetRef` `{ kind: 'entity' }` | **Yes.** Any mod or SRD spell (*Nondetection*, *Light*, *Darkness*, *Silence*) can declare dual creature/object targeting purely in JSON. |
| 37 D&D 3.5e deities + campaign patron shrines (Zuggtmoy) | Hardcoding deity domains/favored weapons/edicts in TS | Individual JSON files in `public/data/rulesets/dnd35e/deities/<id>.json` registered in `DEITY_IDS` + campaign overrides/Zuggtmoy in `realms-of-shroudgarde/deities.json` using existing `DeityDefinitionSchema` | **Yes.** New deities require zero resolver changes. |
| 4 distinct victory paths + voluntary retirement + AwSW epilogues | Hardcoded win-condition checks in `end_condition.system.ts` | `public/data/campaigns/realms-of-shroudgarde/end_conditions.json` & `ambitions.json` composing existing `ConditionPredicate`s (`quest_status`, `actor_level`, `renown_threshold`, `homestead_rank`, `household_members_count`, `has_social_bond`, `ambition_completed`, `faction_standing`, `deity_favor_threshold`, `has_legacy_item`) | **Yes.** Any mod adds new victory paths purely in `end_conditions.json`. |
| Livestock breeding, crops, Leadership cohorts, 4-quadrant romance, notice-board civic jobs | Custom campaign TS scripts | Standard M201–M222 JSON registries (`crops.json`, `policies.json`, `job_types.json`, `occupations.json`, `schedules.json`, `social_actions.json`, `bond_types.json`, `relationship_thresholds.json`, `preference_pools.json`, `dialogue_pools.json`, `quest_templates.json`, `villains.json`, `schemes.json`, `phase_blocks.json`, `nemesis_hierarchies.json`, `rumor_propagation.json`, `knowledge_propagation.json`) | **Yes.** Zero campaign-specific TS branches. |

- **Canonical Field Names:** Zero alias fields added. All schemas use `.strict()` where existing schemas use `.strict()`, and zero uncached Zod `.parse()` calls are added to hot loops (only load/editor-time validation).

---

## 5. Cascading Effects & Dependency Check

### 5.1 Cascading Effects Matrix (Verified Against Exact Planned Edits)

| Planned Change | Upstream Callers / Fixtures / Data | Downstream Consumers / UI / Validators / Saves | Lateral Mirrors / Tests / Docs |
| --- | --- | --- | --- |
| Extend `MacroWorldConfigSchema` (`authoredSites`, `civilizedFactionIds`) + `MacroSimCampaignContext` | `rules.json` in `realms-of-shroudgarde`; `buildMacroSimContext`; `buildLegendsInputFromCampaign` | `worldgen_continent.ts`; `legends_worldgen.worker.ts` (pure JSON serializable — zero `Map`/`Set`/functions); `campaign_validator.ts` (validate `authoredSites` keys, `factionId`, `settlementCategoryId`, `demographicProfileId`) | `tests/world/macro_world*.test.ts` (unaffected when `authoredSites` omitted); `docs/SSOT_CONSOLE.md` |
| Add `RulesetContract.resolveAllDeities?` + `resolveAllDeities` + `resolveMergedDeitiesForCampaign` | `dnd35e_ruleset.ts` implements `resolveAllDeities`; `clergy_rites.ts` imports `resolveDeityDefinition` from `../religion.system.ts` | `end_condition.system.ts:209` (`buildLegacySummary` resolves ruleset deities cleanly); `DeityLawWorkbench.tsx` shows ruleset deities read-only + Override button; `ui_utils.ts:183` deity dropdown includes ruleset deities; `campaign_validator.ts` checks deity refs against merged deities | `tests/social/m209_religion_worship.test.ts` (remains green); `tests/ending/` tests gain ruleset deity names automatically |
| Add `resolveActorPrimarySettlement` in `settlement.system.ts` | `ending_predicates.ts:65` (`homestead_rank`) and `end_condition.system.ts:197` (`buildLegacySummary`) | Homestead victory paths evaluate cleanly even when the player is outside their homestead area | `tests/ending/` & new `tests/integration/unified_dnd35e_campaign.test.ts` |
| Add `contrabandItemTags` (L1/L2/L3 + generic concealment/sense bypass) + `MerchantBuybackRejectionReason.ContrabandRefused` + `DEED_TAG.Contraband` + `CONSOLE_CONCEALMENT_TAG` + `inspect_contraband` consequence | `LawProfileDefinitionSchema` (defaults `[]`); `TriggerConsequenceSchema` (`inspect_contraband`); `realms-of-shroudgarde/law_profiles.json` & customs guard dialogues | `crime.system.ts` (`collectEffectiveItemTags`, `isItemConcealedFromInspector`, `confiscateJurisdictionItems`, `inspectActorForContraband`); `utils/trade.ts:196` (`evaluateMerchantBuybackEligibility`); `shop.system.ts:229`; `TradeModal.tsx:42` (`formatBuybackRejectionLabel` exhaustive switch!); `social_consequences.ts`; `DeityLawWorkbench.tsx` (`contrabandItemTags` field) | `isSupportedConsequenceActionType` picks up `inspect_contraband` automatically; `campaign_validator.ts` accepts `inspect_contraband` automatically! |
| Add dual Creature-or-Item sub-targeting (`SubTargetRef` `'entity'`, `DnD35SubTargetFilterSchema` `'item'`, `item_overlay.allowCreatureTarget`) + update `invisibility.json` | `src/types/game-state.types.ts`; `src/rulesets/dnd35e/types/system/spell_system.types.ts`; `public/data/rulesets/dnd35e/spells/invisibility.json` | `SubTargetPickerModal.tsx` (handle `kind === 'entity'` badge/key); `spell_subtarget.ts` (prepend creature candidate when `allowCreatureTarget: true`, filter `'item'` without natural limbs); `spell_cast_effects.ts` (mutually exclusive creature bundle vs. item overlay) | Existing `invisibility` creature-cast tests stay 100% identical (omitted `subTarget` defaults to creature); refresh `invisibility` runtime fingerprint in `docs/dnd35e/corpus/catalogue/audit/spells.jsonl` via `scripts/audit-dnd35e-corpus.ts` + `scripts/validate-audit-catalogue.ts`! |
| Add 18 deferred corpus deities (`public/data/rulesets/dnd35e/deities/*.json` + `DEITY_IDS`) | `system_content_files.ts` (`DEITY_IDS` 19 → 37); `loader.ts` & `tests/_helpers/fixtures.ts` load automatically via `DND35E_SYSTEM_CONTENT_FILES` | Character creation deity picker, `resolveAllDeities`, altar consecration, `DeityLawWorkbench`, `campaign_validator` | **Wave 222E Audit Catalogue (`docs/dnd35e/corpus/catalogue/audit/deities.jsonl`):** Must recompute fingerprints and promote all 37 verified deities via `scripts/audit-dnd35e-corpus.ts` / `scripts/validate-audit-catalogue.ts` (keeping `lendys` `source-blocked`) so `verify.sh` / audit validation stays clean! |
| Upgrade `realms-of-shroudgarde` (`areas.json` 75 → 80 areas, `rules.json`, `entities.json`, `items.json`, `factions.json`, `status.json`, + 25 living-world JSONs) | `public/data/campaigns.json` & `manifest.json` (`features: ["lifeSim", "schedules", "ecology"]`); `public/data/rulesets/dnd35e/demographic_profiles.json` (+`coastal_port`) | **`tests/economy/currency_trade_campaign.test.ts:264`** (`expect(areaIds.length).toBe(75)` → update to exact new count `80` and verify all 4 new cultural settlements exist); **`tests/economy/currency_trade_campaign.test.ts:688–697`** (do **not** add extra `placedEntities` directly into `shroudgarde_courtyard`, OR keep `shroudgarde_courtyard` with only `silas_merchant` + `elena_scholar` and place new Shroudgarde hub NPCs/altars/boards in `shroudgarde_gate`, `shroudgarde_inner_keep`, `golden_grain_inn`, and the 4 new settlement areas — **zero** test breakage on line 697!); **`tests/world/settlement_demographics_cohorts.test.ts:137`** (`shroudgarde_courtyard` becomes bound, so update that test to check an unbound wilderness area like `forest_haunted`!) | `scripts/run-validator.ts` (runs Zod + cross-ref + `validateWithFuzzer` 5×100 turns on `realms-of-shroudgarde`); `docs/dnd35e/UNIFIED_CAMPAIGN_DESIGN.md`; `docs/MILESTONES.md`; `docs/DECISIONS.md`; `docs/ARCHITECTURE.md`; `docs/SSOT_*.md` |

### 5.2 Downward Dependency (`lint:arch`) Verification
- `src/utils/trade.ts` already imports from `../systems/currency.system.ts`, `../systems/macro/settlement_registry.ts`, and `../systems/social/social_graph.system.ts`.
- `src/systems/crime.system.ts` does **not** import `src/utils/trade.ts` (verified via grep: 0 matches). Importing `resolveJurisdictionLawProfile` and `getMatchedContrabandTags` from `../systems/crime.system.ts` into `src/utils/trade.ts` introduces **zero** cycles.
- `src/systems/religion/clergy_rites.ts` importing `resolveDeityDefinition` from `../religion.system.ts` — verify `religion.system.ts` does NOT import `clergy_rites.ts` (if it does, extract the tiny `resolveDeityDefinition`/`resolveAllDeities`/`resolveMergedDeitiesForCampaign` into a leaf `src/systems/religion/deity_registry.ts` imported by both!). We will check `grep clergy_rites src/systems/religion.system.ts` at Step 1 start and place the SPOC in `deity_registry.ts` if needed to guarantee zero cycles.
- `src/systems/trigger/ending_predicates.ts` and `src/systems/ending/end_condition.system.ts` already import `resolveAreaSettlement` from `../labor/settlement.system.ts` — adding `resolveActorPrimarySettlement` to that import adds zero new edges.

---

## 6. Authentic Live-Pipeline Test Strategy (Rule #22)

**Target File:** `tests/integration/unified_dnd35e_campaign.test.ts`

Every integration test boots the **real** `realms-of-shroudgarde` campaign via `loadCampaignFromDisk('realms-of-shroudgarde')` + `buildGameState`, builds the player through `applyCharacterCreationToPlayer` and chronological `applyLevelUpToActor`, equips real items, generates the continental macro-world via `generateLegendsWorldSync` + `buildMacroSimContextWithRuleset`, and drives live Console/Cartridge systems:

1. **Test 1 — Worldgen, 6 Cultural Settlements, DMG Table 5–2/5–3 Economy & Wild Ecology (223.1):**
   - Run `generateLegendsWorldSync` with `buildLegendsInputFromCampaign(campaign, seed, buildMacroSimContextWithRuleset(campaign))`.
   - Assert deterministic continent repeatability across identical seeds; assert all 6 bound settlements (`shroudgarde_courtyard`, `ironhearth_hold`, `sylvanmere_enclave`, `hearthvale_homestead`, `saltwind_port`, `moathouse_surface`) exist with authored names, distinct factions, matching biomes (`coast` for `saltwind_port`, `mountain`/`hills` for `ironhearth_hold`, `forest` for `sylvanmere_enclave`), valid DMG Table 5–2 GP limits & ready cash caps, valid Table 5–3 highest-level NPC rosters, and seeded M222D `wildPopulations` buckets (`deer`, `wolf`, `boar`, `brown_bear`, `griffon`, `stirge`, `vulture_carrion`, etc.) advancing cleanly over Ring-2 ticks.
2. **Test 2 — Full 37-Deity Pantheon, Clergy Rites, Favor Boons, Apostasy & 3-Level Contraband Law (223.2):**
   - Assert `resolveAllDeities(state)` exposes all 37 D&D 3.5e ruleset deities (19 core + 18 newly authored deferred corpus deities) plus campaign patron overrides (`zuggtmoy_patron`), and `DeityDefinitionSchema` passes on every single entry.
   - Drive live altar offering, favor promotion to `favored`/`chosen` (verifying Layer B sacred/profane `StatModifier` projection in DAG), apostasy wrath + penance debt, and ordained clergy `performAtonementRite`.
   - Drive all **3 levels of `contrabandItemTags` + generic item concealment bypass** across Shroudgarde & Saltwind:
     - **L3 (Mundane & Magical Smuggling):** Customs guard runs `inspectActorForContraband` while player carries `illicit_black_lotus` (`tags: ['contraband', 'poison']`) → forced failed Sleight of Hand files an `act:contraband` warrant; forced high roll smuggles undetected.
     - **L3 (Invisibility Item-Subtarget & Sense Piercing):** Cast real D&D 3.5e *Invisibility* targeting `illicit_black_lotus` via `subTarget: { kind: 'item', itemEntityId }` (verifying player creature does *not* become invisible while the item receives `ItemOverlayEntry` with `invisible` + `concealed:visual`); verify mundane customs guard inspection passes cleanly even on a forced roll of `1`; then grant guard `senses:see_invisibility` and verify the guard pierces the visual concealment and files the warrant! Also verify `invisibility` cast without `subTarget` (or `{ kind: 'entity' }`) still turns the creature invisible as before.
     - **L2 (Lawful Trade Refusal + Fence + Tag-Suppression Glamer):** Lawful merchant (`silas_merchant`) rejects buyback with `MerchantBuybackRejectionReason.ContrabandRefused` (even if the item is merely `invisible`!); fence (`kestrel_fence`, tagged `role:fence`) accepts buyback cleanly; attaching a `PropertyOverlayComponent` with `suppressedTags: ['contraband', 'poison']` (e.g. *Magic Aura* / disguise illusion) also masks the item cleanly for inspection and trade.
     - **L1 (Confiscation + Extradimensional Concealment):** `resolveGuardBountySettlement(..., 'pay_fine')` confiscates mundane contraband + stolen items (while skipping an item carrying `concealed:extradimensional`); `'bribe'` (forced success) clears the warrant while preserving all carried contraband.
   - Advance Villain Schemes & Nemesis promotion (`zuggtmoy` / `lareth`) and verify rumor propagation.
3. **Test 3 — Homestead Claiming, Farming, M222D Husbandry & Breeding, Leadership Cohorts, 4-Quadrant Social & Notice-Board Jobs (223.3):**
   - Travel to `hearthvale_homestead`, claim homestead via `foundOrBindAreaSettlement` (verifying Hearthstone policy toggle, crop plot planting & harvest tick, pasture registration with M222D `dairy_cow` & `wool_sheep` producing `fresh_milk`/`raw_wool`, and biological reproduction via `resolveReproductionAttempt` + `species_compatibility.json`).
   - Level player to L6 + grant `leadership` feat via `applyLevelUpToActor`, verify `resolveCommandAuthority` projects real Leadership cohort/follower caps and `CommandGranularityTier`.
   - Drive live 4-quadrant social actions (`social_actions.json` + `bond_types.json`), courtship → marriage bond, and verify repeatable notice-board civic jobs (`quest_templates.json`) instantiate cleanly.
4. **Test 4 — All 4 Declarative Victory Paths + Voluntary Retirement + AwSW Epilogue Projection (223.4):**
   - Verify `evaluatePlayerEndConditions` triggers each of the 4 victory paths independently (`victory_martial_conqueror`, `victory_homestead_dynasty` even while standing outside `hearthvale_homestead` via `resolveActorPrimarySettlement`, `victory_faction_ascendant`, `victory_pantheon_champion` using a ruleset deity resolved via `resolveDeityDefinition`), plus `retirement_golden_years`, and projects rich `LegacySummaryDTO` epilogue cards.
5. **Test 5 — Deterministic Multi-Seed Headless 5-Pillar Fuzzer (223.4):**
   - Run 3 deterministic seeds × 120 turns via `tickHeadlessTurn` exercising movement, combat/AI, Ring-2 macro-world ticks, schedules/needs, crime/deed evaluation, and homestead/pasture ticks; assert zero uncaught exceptions, zero `NaN` stats/currency/prosperity, bounded entity/rumor/memory budgets, and clean JSON save/load round-trip serialization (`JSON.stringify` / `JSON.parse`).

---

## 7. Task-Specific Planning Considerations *(Self-Extending)*

1. **Protecting `currency_trade_campaign.test.ts:688–697` (`shroudgarde_courtyard` Placed Entities Invariant):**
   - *Trap:* `tests/economy/currency_trade_campaign.test.ts:688–697` asserts that every `placedEntities` entry in `shroudgarde_courtyard` is either `silas_merchant` or `elena_scholar`.
   - *Resolution:* Keep `shroudgarde_courtyard.placedEntities` strictly `[silas_merchant, elena_scholar]`! Place the Shroudgarde customs inspector, notice board, Pelor altar, and fence in adjacent Shroudgarde areas (`shroudgarde_gate`, `shroudgarde_inner_keep`, `golden_grain_inn`, `shroudgarde_inn_cellar`) and place all new regional settlement NPCs/altars/hearthstones in the 4 new settlement areas (`ironhearth_hold`, `sylvanmere_enclave`, `hearthvale_homestead`, `saltwind_port`). Update only line `264` (`expect(areaIds.length).toBe(80)` + checks for the 4 new hubs) and `settlement_demographics_cohorts.test.ts:137` (check unbound `forest_haunted` instead of newly bound `shroudgarde_courtyard`).
2. **Wave 222E Audit Catalogue Lineage & Fingerprint Integrity (`docs/dnd35e/corpus/catalogue/audit/deities.jsonl` & `spells.jsonl`):**
   - *Trap:* Adding 18 deity JSONs to `public/data/rulesets/dnd35e/deities/` and updating `public/data/rulesets/dnd35e/spells/invisibility.json` changes artifact fingerprints for `deities` and `spells:invisibility`. If audit JSONL files are not updated, `scripts/validate-audit-catalogue.ts` will flag stale fingerprints or unpromoted entries.
   - *Resolution:* In Step 3/5, run `bun scripts/audit-dnd35e-corpus.ts` and `bun scripts/validate-audit-catalogue.ts` to refresh the `invisibility` spell fingerprint and promote all 37 verified deities (`in-both` + `verified`) while keeping `lendys` `source-blocked`.
6. **Preventing Accidental Item Auto-Selection When Casting Dual-Target *Invisibility* on a Creature:**
   - *Trap:* In `spell_cast_effects.ts:1267`, pure `item_overlay` spells (like *Sacred Item*) auto-pick `autoCandidates[0]` when `ctx.subTarget` is omitted. If *Invisibility* did that, existing AI/test casts omitting `subTarget` would make a sword invisible instead of the caster!
   - *Resolution:* Gate `item_overlay` auto-selection on `unit.allowCreatureTarget !== true`: when `allowCreatureTarget: true`, omitted `subTarget` (or `{ kind: 'entity' }`) applies strictly the creature `effectBundle`, while `{ kind: 'item', itemEntityId }` (or `ctx.targetItemEntityId`) applies strictly the `item_overlay` unit and skips the creature `effectBundle`. Also update `SubTargetPickerModal.tsx` to render the `entity` option cleanly as the first choice (`Creature`).
3. **Validator Cross-Reference Traps on New Settlement/Living-World Registries:**
   - *Trap:* `campaign_validator.ts` strictly enforces: (a) every `husbandryProfile.yields[i].itemId` exists in `campaign.items`, (b) every `demographicProfiles.*.cohortTemplateByOccupation` exists in `campaign.entities`, (c) every `deity.favoredWeaponId` exists in `campaign.items` (note: system items are merged into `campaign.items` by loader for `dnd35e`, and we omit `favoredWeaponId` for natural-weapon-only `bahamut` / `ilsensine`), (d) every `town`-tagged area MUST NOT also carry `outdoor` or `frontier` tags (verified by `currency_trade_campaign.test.ts:287–290`!), (e) every area connection MUST point to an existing bidirectional area ID and define both `environmentType` and `proceduralPalette`.
   - *Resolution:* Enforce all 5 constraints during JSON authoring and verify via `bun scripts/run-validator.ts` (Stage 8 of `./verify.sh`).
4. **Faction Hostility & `civilizedFactionIds` Safeguard for Ring-2 Caravans:**
   - *Trap:* In `src/systems/macro/macro_world.system.ts:169`, any faction with `nonPlayerEnemies >= 1` is auto-classified into `raiderFactionIds`! In `realms-of-shroudgarde`, `citizens` is hostile to `goblins`, `orcs`, `bandits`, `cultists`, `undead`, `monster` — so currently `citizens` would be misclassified as a raider faction unless `civilizedFactionIds` excludes civilized factions from `raiderFactionIds`!
   - *Resolution:* In `buildMacroSimContext`, when `macroCfg.civilizedFactionIds` is specified (e.g. `["citizens", "ironhearth_clan", "sylvanmere_court", "saltwind_guild"]`), explicitly exclude those IDs from `raiderFactionSet` AND prefer them for procedural town ownership. This ensures Shroudgarde, Ironhearth, Sylvanmere, and Saltwind dispatch friendly overland merchant caravans rather than raiding each other!
5. **`validateWithFuzzer` (`run-validator.ts`) Determinism & Speed:**
   - *Trap:* `validateWithFuzzer` runs 5×100 turns on `realms-of-shroudgarde` during every `./verify.sh`. Heavy schedules or hostile spawns in `shroudgarde_courtyard` could kill the fuzzer actor or slow Stage 8.
   - *Resolution:* Keep `shroudgarde_courtyard` (`dangerRating: 0`, `town`) safe with friendly NPCs; attach `inspect_contraband` to dialogue options / gate checks (not instant-hostile spawns); keep `macroTickIntervalTurns: 100` so Ring-2 ticks fire cleanly without per-turn overhead.

---

## 8. Detailed Step-by-Step Implementation & Code/JSON Snippets

### Step 1 — Tier 1 Console SPOCs, Schema Extensions & Old-Brain Eviction

#### 1A. `MacroWorldConfigSchema.authoredSites` & `civilizedFactionIds`
- **`src/types/campaign/meta.ts`** (inside `MacroWorldConfigSchema`):
```ts
/** Authored Ring-2 continental settlement preset overriding procedural site generation. */
export const MacroAuthoredSitePresetSchema = z
  .object({
    name: z.string().min(1),
    archetype: z.enum(['capital', 'town', 'fortress', 'hamlet', 'shrine', 'ruin', 'homestead']),
    factionId: zRef('faction').min(1),
    status: z.enum(['intact', 'besieged', 'raided', 'burned', 'ruined', 'abandoned']).default('intact'),
    preferredBiomes: z.array(z.enum(['ocean', 'coast', 'plains', 'forest', 'hills', 'mountain', 'desert', 'tundra', 'swamp'])).optional(),
    requireCoast: z.boolean().optional(),
    settlementCategoryId: zRef('settlementCategory').min(1).optional(),
    demographicProfileId: zRef('demographicProfile').min(1).optional(),
    initialPopulation: z.number().int().positive().optional(),
    initialProsperity: z.number().int().min(0).max(100).optional(),
    initialGarrison: z.number().int().nonnegative().optional()
  })
  .strict();

// Added to MacroWorldConfigSchema:
civilizedFactionIds: zRefArray('faction').optional(),
authoredSites: z.record(z.string().min(1), MacroAuthoredSitePresetSchema).optional()
```
- **`src/types/macro_world.types.ts`**: Extend `MacroSimCampaignContext` with optional `civilizedFactionIds?: ReadonlyArray<string>` and enrich `sitePresets` value shape with optional `name`, `archetype`, `factionId`, `status`, `preferredBiomes`, `requireCoast`, `initialPopulation`, `initialProsperity`, `initialGarrison`.
- **`src/systems/macro/macro_world.system.ts`** (`buildMacroSimContext`):
  - Honor `macroCfg?.civilizedFactionIds`: exclude them from `raiderFactionSet` and pass `civilizedFactionIds` into `MacroSimCampaignContext`.
  - Merge `macroCfg?.authoredSites` with `areaDef.settlementCategoryId` / `areaDef.demographicProfileId` into `sitePresets`.
- **`src/map/worldgen_continent.ts`** (`generateContinentalMacroWorld`):
  - Place authored site IDs (`Object.entries(input.context.sitePresets ?? {})` that carry `name`/`archetype`/`preferredBiomes`) **first**: score habitable cells by `preferredBiomes` match (`+100`), `requireCoast` coastal-adjacency match (`+80`), min-separation (`SITE_MIN_SEPARATION_CELLS`), and deterministic `hash2D` tie-break.
  - Use `civilizedFactionIds` (falling back to non-`'player'`, non-raider factions, then `factions`) for remaining procedural sites.
  - Preserve existing deterministic behavior 100% when `authoredSites` and `civilizedFactionIds` are omitted.
- **`src/editor/campaign_validator.ts`**: Validate `rules.macroWorld.civilizedFactionIds` and `rules.macroWorld.authoredSites` references (`factionId`, `settlementCategoryId`, `demographicProfileId`).

#### 1B. Unified Deity Registry SPOC (`resolveDeityDefinition`, `resolveAllDeities`, `resolveMergedDeitiesForCampaign`)
- **`src/types/ruleset.types.ts`** (`RulesetContract`):
```ts
resolveAllDeities?(state: Readonly<GameState>): Readonly<Record<string, DeityDefinition>>;
```
- **`src/rulesets/dnd35e/dnd35e_ruleset.ts`**:
```ts
resolveAllDeities(state) {
  return getDnD35SystemContent(state.campaign)?.deities ?? {};
},
```
- **`src/systems/religion/deity_registry.ts`** (or directly in `src/systems/religion.system.ts` if `religion.system.ts` does not import `clergy_rites.ts` — verified at Step 1 start):
```ts
export function resolveAllDeities(state: Readonly<GameState>): Readonly<Record<string, DeityDefinition>> {
  const rulesetAll = getActiveRuleset(state as GameState)?.resolveAllDeities?.(state) ?? {};
  return { ...rulesetAll, ...(state.campaign?.deities ?? {}) };
}

export function resolveMergedDeitiesForCampaign(
  campaign: Readonly<CampaignData>
): Readonly<Record<string, DeityDefinition>> {
  const contract = getRuleset(campaign.manifest?.rulesetId);
  const pseudoState = { campaign } as Readonly<GameState>;
  return { ...(contract.resolveAllDeities?.(pseudoState) ?? {}), ...(campaign.deities ?? {}) };
}
```
- **Old-Brain Evictions & Callers Wired:**
  - `src/systems/religion/clergy_rites.ts:67`: remove duplicate `resolveDeityDefinition`; import from canonical SPOC.
  - `src/systems/ending/end_condition.system.ts:209`: replace `state.campaign.deities[religion.deityOrPatronId]` with `resolveDeityDefinition(state, religion.deityOrPatronId)`.
  - `src/rendering/ui/ui_utils.ts:183`: use `resolveMergedDeitiesForCampaign(doc)` for `case 'deity':`.
  - `src/rendering/ui/editor/workbenches/DeityLawWorkbench.tsx`: list merged deities from `resolveMergedDeitiesForCampaign(doc)`, tagging ruleset-only entries with `[Ruleset]` badge and showing a read-only preview + **"Override in Campaign"** button that clones the deity into `doc.deities[id]`. Also expose `contrabandItemTags` in `LAW_JURISDICTION_FIELDS`.
  - `src/editor/campaign_validator.ts:826`: validate both campaign deities and cross-references (`deityId` in conditions/altars/entities) against `resolveMergedDeitiesForCampaign(target)`.

#### 1C. Unified `resolveActorPrimarySettlement` SPOC
- **`src/systems/labor/settlement.system.ts`**:
```ts
export function resolveActorPrimarySettlement(
  state: Readonly<GameState>,
  actorId: EntityId | undefined,
  explicitAreaId?: string
): SettlementSiteState | undefined {
  if (explicitAreaId !== undefined) {
    return resolveAreaSettlement(state, explicitAreaId);
  }
  if (actorId !== undefined) {
    const household =
      Object.values(state.households ?? {}).find(
        (h) => h.headEntityId === actorId || h.memberEntityIds.includes(actorId)
      ) ?? Object.values(state.households ?? {}).find((h) => h.formerHeadEntityId === actorId);
    if (household?.homeAreaId) {
      const homeSettlement = resolveAreaSettlement(state, household.homeAreaId);
      if (homeSettlement) return homeSettlement;
    }
    const owned = Object.values(state.colonyState?.settlements ?? {}).find((s) => s.ownerEntityId === actorId);
    if (owned) return owned;
  }
  return resolveAreaSettlement(state, state.currentAreaId);
}
```
- Wire `src/systems/trigger/ending_predicates.ts:65` (`homestead_rank`) and `src/systems/ending/end_condition.system.ts:197` (`buildLegacySummary`) through `resolveActorPrimarySettlement`.

#### 1D. Three-Level `contrabandItemTags` Enforcement + Generic Item Concealment & Sense Bypass
- **`src/constants/protocol_keys.constants.ts`**: Add canonical Tier 1 concealment & sense-piercing protocol keys (zero spell IDs!):
```ts
/** Canonical Tier 1 item concealment tags honored by inspection & confiscation resolvers. */
export const CONSOLE_CONCEALMENT_TAG = {
  Invisible: 'invisible',
  Visual: 'concealed:visual',
  Physical: 'concealed:physical',
  Extradimensional: 'concealed:extradimensional',
  Absolute: 'concealed:absolute'
} as const;

/** Canonical Tier 1 inspector sense tags capable of piercing magical/visual item concealment. */
export const CONSOLE_INSPECTION_SENSE_TAG = {
  SeeInvisibility: 'senses:see_invisibility',
  TrueSeeing: 'senses:true_seeing',
  DetectMagic: 'senses:detect_magic'
} as const;
```
- **`src/types/campaign/social.ts`** (`LawProfileDefinitionSchema`):
```ts
contrabandItemTags: zTagArray({ workbenchGroup: 'deity_law_workbench' }).default([]),
```
- **`src/constants/macro_world.constants.ts`** (`MerchantBuybackRejectionReason`):
```ts
export enum MerchantBuybackRejectionReason {
  ExceedsGpLimit = 'exceeds_gp_limit',
  InsufficientReadyCash = 'insufficient_ready_cash',
  ContrabandRefused = 'contraband_refused'
}
```
- **`src/constants/social.constants.ts`**: Add `Contraband: 'act:contraband'` to `DEED_TAG`, plus named constants `CONTRABAND_FENCE_TAGS = ['role:fence', 'black_market']`, `DEFAULT_CONTRABAND_INSPECTION_BASE_DC = 12`, `CONTRABAND_INSPECTION_SKILL_IDS = ['sleight_of_hand', 'bluff']`, `GUARD_INSPECTION_SKILL_IDS = ['spot', 'search']`.
- **`src/systems/crime.system.ts`**:
  - Export `collectEffectiveItemTags(state, itemEntityId, itemDef)`: unions `itemDef?.tags`, instance `TagsComponent.tags`, active `ItemComponent.itemOverlays[].grantedTags`, and `PropertyOverlayComponent.grantedTags` (filtering out `PropertyOverlayComponent.suppressedTags`).
  - Export `isItemConcealedFromInspector(state, effectiveTags, inspectorId, mode: 'inspect' | 'confiscate')`:
    - Reads inspector's active sense tags via `getActiveRuleset(state)?.resolveActorEffectiveTags?.(state, inspectorId)` + `TagsComponent` + `StatusEffectsComponent.grantedTags`.
    - `concealed:absolute` → concealed in both `'inspect'` and `'confiscate'`.
    - `concealed:extradimensional` → concealed in both `'inspect'` and `'confiscate'` unless inspector has `senses:detect_magic` or `senses:true_seeing`.
    - `concealed:physical` → concealed during `'inspect'` unless inspector has `senses:detect_magic` or `senses:true_seeing` (physical frisk during `'confiscate'` still finds it).
    - `invisible` / `concealed:visual` → concealed during `'inspect'` unless inspector has `senses:see_invisibility` or `senses:true_seeing` (physical frisk during `'confiscate'` still finds it unless also extradimensional/absolute).
  - Export `getMatchedContrabandTags(state, itemEntityId, itemDef, lawProfile)` backed by `collectEffectiveItemTags`.
  - **Level 1:** Replace `confiscateTaggedStolenItems` with `confiscateJurisdictionItems(state, actorId, lawProfile, guardId?)` seizing items matching `STOLEN_ITEM_TAG` OR `lawProfile?.contrabandItemTags` (skipping items where `isItemConcealedFromInspector(..., 'confiscate')` is true). Called by `pay_fine` and `serve_jail` (skipped by `bribe`).
  - **Level 3:** Export `inspectActorForContraband(state, actorId, guardId, options?)`:
    1. Resolves active `lawProfile` for guard's faction & `state.currentAreaId`. If `contrabandItemTags.length === 0`, returns `{ state, checked: false, foundContrabandIds: [], concealedContrabandIds: [], detected: false }`.
    2. Scans actor's inventory & equipped items via `getMatchedContrabandTags`, partitioning into `concealedContrabandIds` (`isItemConcealedFromInspector(..., 'inspect') === true`) and `detectableIds`. If `detectableIds.length === 0`, logs clean inspection and returns cleanly!
    3. Rolls actor concealment (`max(sleight_of_hand, bluff)` + `d20`) vs. guard detection (`max(DEFAULT_CONTRABAND_INSPECTION_BASE_DC, 10 + max(spot, search))`). Optional `forcedActorRoll` / `forcedGuardRoll` for deterministic testing.
    4. On detection: respects active `IdentityMaskComponent` alias isolation, calls `recordCrimeBounty(state, { jurisdictionId: lawProfile.id, factionId: lawProfile.factionId, ..., deedTags: [DEED_TAG.Contraband] })`, logs diegetic guard accusation, and returns `{ state, checked: true, foundContrabandIds: detectableIds, concealedContrabandIds, detected: true, bountyRecorded }`.
- **`src/utils/trade.ts:196`** (**Level 2**):
  - Extend `evaluateMerchantBuybackEligibility` parameter `itemDef` to accept optional `tags?: ReadonlyArray<string>` and optional 6th parameter `itemEntityId?: EntityId`.
  - Resolve merchant faction & active `lawProfile = resolveJurisdictionLawProfile(state, merchantFaction, state.currentAreaId)`.
  - Uses `getMatchedContrabandTags(state, itemEntityId, itemDef, lawProfile)` (which automatically honors `PropertyOverlayComponent.suppressedTags` masking, while NOT letting mere `invisible` bypass merchant inspection!). If matched and merchant lacks `CONTRABAND_FENCE_TAGS`, returns `{ allowed: false, rejectionCode: MerchantBuybackRejectionReason.ContrabandRefused, reason: 'Refused: contraband prohibited under local law.', economyProfile }`.
  - Update `src/systems/shop.system.ts:229` and `src/rendering/ui/modals/TradeModal.tsx:233` to pass `itemEntityId`, and add `case MerchantBuybackRejectionReason.ContrabandRefused: return 'Contraband';` to `TradeModal.tsx:42`.
- **`src/types/trigger.types.ts`** & **`src/systems/trigger/social_consequences.ts`**:
  - Add `z.object({ type: z.literal('inspect_contraband'), jurisdictionId: zRef('lawProfile').optional(), onCleanNodeId: z.string().optional(), onCaughtNodeId: z.string().optional() })` to `ConsequenceActionSchema` and implement handler in `social_consequences.ts`.

#### 1E. Dual Creature-or-Item Spell Sub-Targeting & `invisibility.json`
- **`src/types/game-state.types.ts:320`** (`SubTargetRef`):
  - Add `| { readonly kind: 'entity'; readonly entityId: EntityId }`.
- **`src/rendering/ui/modals/SubTargetPickerModal.tsx`**:
  - Handle `cand.ref.kind === 'entity'` in key generation (`entity:${cand.ref.entityId}`) and badge display (`Creature`).
- **`src/rulesets/dnd35e/types/system/spell_system.types.ts`**:
  - Add `'item'` to `DnD35SubTargetFilterSchema` (matches any carried/equipped item, excluding natural weapon limbs).
  - Add `allowCreatureTarget: z.boolean().optional()` to the `item_overlay` variant of `DnD35SpellEffectUnitSchema`.
- **`src/rulesets/dnd35e/magic/spell_subtarget.ts`**:
  - Update `itemMatchesOverlayFilter` (`if (filter === 'any' || filter === 'item') return true;`) and `formatFilterClassLabel` (`case 'item': return 'All Carried Items';`).
  - Keep natural-limb enumeration out when `filter === 'item'` (line `239` stays `'natural_weapon' | 'weapon_or_natural' | 'any'`).
  - In `collectDnD35eSpellSubTargetCandidates` (line `485`): when `overlayUnit.allowCreatureTarget === true`, prepend `{ ref: { kind: 'entity', entityId: targetEntityId }, label: `${targetName} (Creature)`, categoryLabel: 'Creature', detail: 'Apply directly to creature', isEquippedOrNatural: true }` before the item candidates.
- **`src/rulesets/dnd35e/magic/spell_cast_effects.ts`**:
  - In `applyResolvedSpellEffectsToTarget` (line `1644`): detect `hasDualCreatureItemOverlay` and `isItemSubTargetSelected` (`ctx.subTarget?.kind === 'item' || ctx.subTarget?.kind === 'all_matching' || ctx.targetItemEntityId !== undefined`). When `isItemSubTargetSelected`, skip applying the creature-level top-level `ctx.spell.effectBundle` so only the `item_overlay` unit runs; when false, apply creature `effectBundle` and skip `item_overlay` units with `allowCreatureTarget === true`.
- **`public/data/rulesets/dnd35e/spells/invisibility.json`**:
  - Keep existing top-level `effectBundle` untouched for creature casting, and add `"effectUnits": [{ "type": "item_overlay", "unitId": "invisibility_object_overlay", "targetRole": "primary_target", "targetItemFilter": "item", "allowCreatureTarget": true, "effectBundle": { "bundleId": "invisibility_object_bundle", "name": "Invisibility (Object)", "category": "trait", "usageMode": "passive", "modifiers": [], "ruleOverrides": [], "grantedTags": ["invisible", "concealment:total", "concealed:visual"], "immunities": [], "vulnerabilities": [], "energyResistances": {}, "activatedAbilities": [], "classSkillsAdded": [], "grantedFeats": [], "virtualFeatGrants": [] } }]`.

---

### Step 2 — Task 223.1: World Bible + Multi-Biome Continent + 6 Cultural Settlements + Ecology

1. **Author World Bible (`docs/dnd35e/UNIFIED_CAMPAIGN_DESIGN.md`):**
   - Continental geography (The Shroudgarde Marches), 6 cultural settlements matrix (biome, archetype, DMG Table 5–2 category, demographic profile, GP limit, faction, patron deity, law profile & contraband tags, local quest/dungeon hooks), regional CR progression curve (L1–L20), 37-deity pantheon & shrine map, competing faction & Villain Scheme dynamics, homestead/husbandry/Leadership/4-quadrant social loop, and the 4 declarative victory paths.
2. **Add `coastal_port` Demographic Profile (`public/data/rulesets/dnd35e/demographic_profiles.json`):**
   - Maritime mixed demographics (`human 62%`, `halfling 14%`, `half_elf 10%`, `gnome 8%`, `dwarf 6%`), DMG Table 5–3 class rolls favoring `rogue`, `bard`, `fighter`, `cleric`, `wizard`, `expert`, `commoner`, and coastal occupations (`sailor`, `merchant`, `guard`, `innkeeper`, `crafter`, `farmer`).
3. **Expand `realms-of-shroudgarde/areas.json` (75 → 80 areas; preserving all 75 existing areas & `shroudgarde_courtyard` placedEntities intact):**
   - **`ironhearth_hold`** (`town`, `underground`, `large_town`, `dwarven_hold`, linked north from `outer_crossroads` / `mountain_pass`): Dwarven Mountain Hold of Clan Ironhearth (Moradin altar, Thane Borin Ironhearth, Dwarven Master Smith, Clan Law Guard).
   - **`sylvanmere_enclave`** (`town`, `outdoors`, `small_town`, `elven_enclave`, linked west from `forest_haunted`): Elven Forest Enclave of the Sylvanmere Court (Corellon Larethian & Ehlonna shrines, Lorekeeper Aelindra, Warden Thalanil, Herbalist).
   - **`hearthvale_homestead`** (`homestead`, `outdoors`, `thorp`, `human_frontier`, linked east from `orlane_east`): Claimable Frontier Thorp & Player Homestead featuring `__hearthstone__`, `__notice_board__`, arable soil plots, pasture enclosures, M222D livestock (`dairy_cow`, `wool_sheep`, `farm_goat`, `farm_pig`, `farm_horse`, `barn_chicken`), `homestead_farmer`, and Reeve Maren.
   - **`saltwind_port`** (`town`, `outdoors`, `small_city`, `coastal_port`, linked south from `outer_crossroads`): Coastal Port of the Saltwind Admiralty Guild (Fharlanghn & Olidammara shrines, Harbor Master Corvus, Customs Inspector Vance with `inspect_contraband` dialogue, black-market fence `kestrel_fence` tagged `role:fence`, shipwright, notice board).
   - **`saltwind_dockside`** (`docks`, `outdoors`, linked east from `saltwind_port`): Dockside pier & moored vessel connecting maritime rumors, contraband smuggling encounters, and sea-coast access.
   - **6th Cultural Site (`moathouse_surface`, existing area):** Bound to `site_moathouse` (`archetype: 'ruin'`, `status: 'ruined'`, `factionId: 'cultists'`, `preferredBiomes: ['swamp', 'plains']`) representing the Ancient Ruins & Temple of Elemental Evil surface approach!
4. **Configure `realms-of-shroudgarde/rules.json`, `manifest.json`, and `public/data/campaigns.json`:**
   - `rules.macroWorld`: `enabled: true`, `worldSeed: 350223`, `worldWidth: 32`, `worldHeight: 32`, `historyYears: 150`, `siteCount: 12`, `macroTickIntervalTurns: 100`, `enableWeatherFronts: true`, `civilizedFactionIds: ["citizens", "ironhearth_clan", "sylvanmere_court", "saltwind_guild"]`, `raiderFactionTags: ["bandits", "goblins", "orcs", "cultists", "undead", "monster"]`, `areaSiteBindings` mapping all 6 settlements (`shroudgarde_courtyard` → `site_shroudgarde`, `ironhearth_hold` → `site_ironhearth`, `sylvanmere_enclave` → `site_sylvanmere`, `hearthvale_homestead` → `site_hearthvale`, `saltwind_port` → `site_saltwind`, `moathouse_surface` → `site_moathouse`), `authoredSites` presets for all 6, and `wildEcologyRules` populated from M222D SRD bestiary (`deer`, `boar`, `wolf`, `dire_wolf`, `brown_bear`, `black_bear`, `griffon`, `owlbear`, `stirge`, `giant_spider`, `vulture_carrion`, `goblin_forager`) across `plains`, `forest`, `hills`, `mountain`, `swamp`, `coast`.
   - `rules.lifeSim`: `enabled: true`, `intimacyMode: "systemic_intimacy"`, `fertilityMode: "biological_simulation"`, `privacyMode: "strict_spatial_los"`, `autonomyMode: "background_autonomous"`, `allowHeirContinuation: true`, `daysPerYear: 365`.
   - `rules.psychology`, `rules.workRate`, `rules.worldClock`, `rules.calendarFestivals` (Solstice of Pelor, Midwinter Hearth, Harvest Faire, Founders' Forge).
   - `manifest.json` & `public/data/campaigns.json`: `features: ["lifeSim", "schedules", "ecology"]`, updated flagship description.

---

### Step 3 — Task 223.2: 37-Deity Pantheon, Jurisdictional Law Profiles & Competing Faction/Villain Hierarchies

1. **Author 18 Deferred Corpus Deities (`public/data/rulesets/dnd35e/deities/<id>.json` + `src/rulesets/dnd35e/system_content_files.ts` `DEITY_IDS`):**
   - All 18 `authorable-now` entries verified directly against `docs/dnd35e/corpus/compendium/deities/gods.md`:
     `afflux`, `aasterinian`, `astilabor`, `bahamut`, `chronepsis`, `doresain`, `evening_glory`, `falazure`, `garyx`, `hlal`, `ilsensine`, `io`, `kurtulmak`, `lolth`, `orcus`, `tamara`, `tiamat`, `zuoken`.
   - Each file strictly conforms to `DeityDefinitionSchema` with corpus-accurate `deityAlignment`, `domains` (canonical SRD intersection), `favoredWeaponId` (verified against `ITEM_IDS`, omitted for natural-weapon-only `bahamut`/`ilsensine`), `tagAffinities`, `tabooTags`, `deedReactionRules` (edicts + anathemas), `favorTierBoons` (`favored` & `chosen` Layer B `StatModifier`s), `prayerInterventions`, `apostasyWrath`, and `whisperSnippets`.
2. **Campaign Pantheon Overrides (`realms-of-shroudgarde/deities.json`):**
   - Author campaign-local cult patron `zuggtmoy_patron` (Demoness Lady of Fungi, CE, linked to `avatarTemplateId: "zuggtmoy_queen"`) + regional shrine overrides/whispers as needed while inheriting all 37 D&D 3.5e deities cleanly via `resolveAllDeities`.
   - Place altars (`altar_pelor`, `altar_moradin`, `altar_corellon`, `altar_fharlanghn`, `altar_zuggtmoy`) and ordained clergy (`isabelle_cleric` updated with Pelor clergy tags/atonement, plus clergy of Moradin, Corellon, and Fharlanghn in their respective settlements).
3. **5 Distinct Regional Law Profiles (`realms-of-shroudgarde/law_profiles.json`):**
   - `shroudgarde_law` (`citizens`, `shroudgarde_*`): strict theft/assault/murder/contraband tariffs; `contrabandItemTags: ["contraband", "necromancy", "poison"]`.
   - `ironhearth_clan_law` (`ironhearth_clan`, `ironhearth_hold`): stern honor/oath/smuggling code, high bribe DC (`18`), `contrabandItemTags: ["contraband", "stolen_relic", "goblin_taint"]`.
   - `sylvanmere_compact` (`sylvanmere_court`, `sylvanmere_enclave`): bans nature desecration & dark necromancy, high fine/no bribe on desecration, `contrabandItemTags: ["contraband", "desecrate_nature", "necromancy"]`.
   - `saltwind_admiralty` (`saltwind_guild`, `saltwind_port`, `saltwind_dockside`): mercantile customs charter, lower bribe DC (`12`), customs inspections (`inspect_contraband`), `contrabandItemTags: ["contraband", "untaxed_cargo", "poison"]`.
   - `hearthvale_charter` (`citizens`, `hearthvale_homestead`): lenient frontier charter protecting livestock/homestead property, `contrabandItemTags: ["contraband", "necromancy"]`.
4. **Expanded Factions, Villains, Schemes, Nemesis & Rumor Graphs (`realms-of-shroudgarde/`):**
   - `factions.json`: preserve all 10 existing factions + add `ironhearth_clan`, `sylvanmere_court`, `saltwind_guild` with rich diplomatic matrix.
   - `villains.json`, `schemes.json`, `phase_blocks.json`: active multi-phase Villain Schemes for `zuggtmoy` (*The Fungal Bloom*, corrupting outer regions & escalating ToEE) and `lareth` (*Shadow Over the Moathouse*, raiding trade roads & abducting frontier villagers).
   - `nemesis_hierarchies.json`: `elemental_evil_cult` (Cult Acolytes → War-Priests → High Lieutenants under Lareth/Zuggtmoy) & `shroudgarde_underworld` (Bandit Cutpurses → Smuggler Captains).
   - `rumor_propagation.json` & `knowledge_propagation.json`: cross-settlement rumor spread for Villain Schemes, bounties, contraband busts, and deity miracles.

---

### Step 4 — Task 223.3: Homesteads, Husbandry/Farming, Leadership Cohorts, 4-Quadrant Social & Notice-Board Jobs

1. **Entities (`realms-of-shroudgarde/entities.json` — preserving all 65 existing entities):**
   - Add all species-compatibility & husbandry livestock templates (`homestead_farmer`, `dairy_cow`, `wool_sheep`, `farm_goat`, `farm_pig`, `farm_horse`, `barn_chicken`, `wolf_pup`) with `husbandryProfile` yields, M222D race/archetype links, and reproduction tags.
   - Add interactables (`__hearthstone__`, `__notice_board__`, regional altars).
   - Add cultural settlement NPCs (rulers, ordained clergy, customs guard `customs_inspector_vance`, black-market fence `kestrel_fence` with `role:fence` + `black_market`, recruitable Leadership cohorts/followers `squire_rowan`, `scout_lyra`, `acolyte_tomas`, romanceable townsfolk across all 4 settlements, and regional shopkeepers/innkeepers).
2. **Items (`realms-of-shroudgarde/items.json` — preserving all 14 existing items):**
   - Add husbandry yields (`fresh_milk`, `raw_wool`, `goat_milk`, `truffle_meat`, `farm_egg`, `fertilized_egg`, `dragon_egg`), crop seeds & harvests (`wheat_seed`, `wheat_bundle`, `barley_seed`, `barley_sheaf`, `moonherb_seed`, `moonherb_leaf`), contraband items (`illicit_black_lotus`, `untaxed_spices`, `forbidden_bone_fetish`), and consecrated heirloom relic (`sunblade_relic` / `shroudgarde_heirloom`).
3. **Living-World Registries (`realms-of-shroudgarde/`):**
   - `crops.json` (wheat, barley, silver-turnip, moonherb — tied to seasons & soil fertility).
   - `policies.json` (Open Trade Charter, Militia Levy, Sanctuary Tithe, Agricultural Subsidy, Free Tavern Lodging).
   - `job_types.json`, `occupations.json`, `schedules.json`, `need_definitions.json`.
   - `preference_pools.json`, `personality_generation.json`, `identity_generation.json` (culturally flavored human, dwarf, elf, halfling, gnome pools).
   - `social_actions.json` (conversation, gift, court, praise, spar, confess, propose_marriage, intimate_rendezvous, intimidate, blackmail — covering all 4 quadrants), `bond_types.json` (`friend`, `rival`, `lover`, `spouse`, `sworn_shield`, `nemesis`, `cohort` with declarative cultural exclusivity clauses), `relationship_thresholds.json`.
   - `dialogue_pools.json` (Stage-2 procedural Ruskin snippets for greetings, customs inspections, deity whispers, bounties, romance, and regional gossip).
   - `dialogues.json`: preserve all 16 existing quest dialogues + add dialogues for Thane Borin, Lorekeeper Aelindra, Harbor Master Corvus, Customs Inspector Vance (`inspect_contraband`), Kestrel the Fence, Reeve Maren, ordained clergy (`perform_atonement`), and recruitable Leadership cohorts.
   - `quest_templates.json`: repeatable notice-board civic jobs (bounty hunting bandits/undead, delivering grain/ore between settlements, escort/patrol shifts, gathering moonherb, clearing dungeon pests).

---

### Step 5 — Task 223.4: 4 Victory Paths, Ambitions, Integration Suite, Audit Promotion & 8-Stage Verification

1. **Author `realms-of-shroudgarde/ambitions.json` & `end_conditions.json`:**
   - **Ambitions:** `conquer_elemental_evil`, `found_a_dynasty`, `prosperous_homestead`, `unifier_of_the_marches`, `champion_of_faith`, `master_of_coin`.
   - **4 Victory Paths + Voluntary Retirement (`end_conditions.json`):**
     1. `victory_martial_conqueror` — Dungeon & Martial Conqueror (`quest_status` on ToEE/Crypts/Dragon + `actor_level >= 10` / `renown_threshold fame >= 60`).
     2. `victory_homestead_dynasty` — Homestead & Dynasty Founder (`homestead_rank >= 3` + `household_members_count >= 3` + `has_social_bond spouse >= 1` + `ambition_completed found_a_dynasty`).
     3. `victory_faction_ascendant` — Faction & Political Ascendant (`faction_standing citizens >= 60` + `faction_standing ironhearth_clan >= 50` + `faction_standing saltwind_guild >= 50` + `renown_threshold fame >= 80`).
     4. `victory_pantheon_champion` — Champion of the Pantheon (`deity_favor_threshold >= 100` for any of the 37+ deities + `ambition_completed champion_of_faith`).
     5. `retirement_golden_years` — Voluntary Retirement (`manualOnly: true`, preserves heir succession & full `LegacySummaryDTO`).
   - Each ending defines rich conditional AwSW `epilogueFragments` reacting to quests, dynasty/spouse, faction standings, patron deity, wanted status, and legacy heirlooms.
2. **Write `tests/integration/unified_dnd35e_campaign.test.ts`** (Section 6 live-pipeline suite + deterministic 3-seed headless 5-pillar fuzzer) & update the 2 coupled test assertions (`tests/economy/currency_trade_campaign.test.ts:264`, `tests/world/settlement_demographics_cohorts.test.ts:137`).
3. **Sync Audit Catalogue, SSOT & Project Docs:**
   - Promote all 37 verified deities in `docs/dnd35e/corpus/catalogue/audit/deities.jsonl` and validate via `bun scripts/validate-audit-catalogue.ts`.
   - Regenerate `docs/SSOT_*.md` via `bun scripts/map-codebase.ts` if any `.ts` files were added/changed.
   - Update `docs/MILESTONES.md`, `docs/DECISIONS.md`, and `docs/ARCHITECTURE.md`.
4. **Full 8-Stage Verification:** Run `./verify.sh` (`tsc`, `format`, `lint`, `lint:arch`, `lint:deadcode`, `bun test`, `build`, `scripts/run-validator.ts`) to 0 errors!

---

*End of Phase 2 Implementation Plan — Awaiting explicit User approval at Gate 2 before modifying any codebase files.*
