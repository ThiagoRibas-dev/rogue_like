# Phase 1 Research Notes — Milestone 222: Tier-3 Parity Remediation, Priority Living-World Content Intake & SRD Bestiary / Livestock

> **Status:** Phase 1 Research Confirmed — Synced to `docs/implementation_plan.md` & `docs/MILESTONES.md` (**Waves `222A` → `222E`**) (Baseline commit: `7aff862c6`, global runtime fingerprint `7c3550f1c490538741c6d67b278e9e5bc534f06ac52a5a4a27ff0453ae6f424a`, `9,473 / 9,473` complete / `0` pending, `0 / 153` open Cartridge gaps, `0 / 118` open Console gaps).

## Phase 1 Checklist (`AGENTS.md`)

- [x] **Console Generalization & Anti-Silo Trade-Off Check (§2):** Evaluated each M222 intake/remediation need (`stageTableId`/`defaultHusbandryProfile` hydration bridge, `subtypes/swarm.json`, living-world skill helpers, `DnD35ConditionId` parity, and deterministic audit promotion) with explicit generalization boundaries and exclusions.
- [x] **Existing Primitives & Fragmentation Audit (SPOC) (§3):** Audited canonical SPOC owners across spell casting, psionics manifestation, character creation/level-up, spawn hydration, skill verbs/checks, creature advancement, condition registry, system content IDs, and audit scripts.
- [x] **Three-Tier & Declarative Purity Check (§4):** Verified 3-tier placement (0 new Console silos, minimal pure-rule Tier-2 extensions, all content in Tier-3 JSON) and passed the **"New Content Mod" Litmus Test**.
- [x] **Cascading Effects Map (`Upstream / Downstream / Lateral`) (§5):** Mapped registry/disk parity, race schema extensions, `DnD35ConditionId` exhaustive switches, `stage_tables.json`/`species_compatibility.json`, audit ledger ordering, and test suite timeout budgets.
- [x] **Task-Specific Research Considerations *(Self-Extending)* (§6):** Surfaced and answered 5 M222-specific invariants and traps (audit lineage ordering, schema `automaticLanguages` default pollution, 90 already-shipped M220–M221C artifact promotions + 19 deity guardrails, `compendium/monsters/` stub mutability, and test suite parallel cold-load budget).

---

## 1. Ground-Truth Scope & Audit Ledger Reconciliation (`7aff862c6`)

Running live queries against `docs/dnd35e/corpus/catalogue/audit/*.jsonl` surfaces exact post-Wave 221C baselines vs. the pre-M220 header counts in `docs/MILESTONES.md` (`418` `declared-only`, `344` `authorable-now`, `112` feats):

### 1.1 Domain Ledger Breakdown (`9,473` Total Entries, `0` Pending)

| Domain | `verified-implemented` | `declared-only` | `authorable-now` | `cartridge-primitive-missing` *(90 now shipped!)* | `composition-required` | `source-blocked` | `reference-only` |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `spells` (`4,654`) | 44 | **219** | **175** | 136 *(3 shipped)* | 3,253 | 825 | 2 |
| `psionics` (`430`) | 6 | **10** | **19** | 25 *(7 shipped)* | 369 | 0 | 1 |
| `feats` (`1,966`) | 43 | **103** | **107** *(2 shipped)* | 174 *(75 shipped)* | 1,507 | 29 | 3 |
| `items` (`405`) | 13 | **20** | **63** | 34 *(2 shipped)* | 260 | 0 | 15 |
| `classes` (`360`) | 9 | **12** | **22** | 7 *(3 shipped)* | 307 | 3 | 0 |
| `races` (`395`) | 0 | **12** | 0 | 0 | 0 | 374 | 9 |
| `rules` (`250`) | 48 | **14** | **2** | 12 | 145 | 3 | 26 |
| `deities` (`38`) | 0 *(guardrail)* | **19** | **18** | 0 | 0 | 1 | 0 |
| `monsters` (`975`) | 0 | 0 | 0 | 0 | 0 | 975 | 0 |
| **Total (`9,473`)** | **163** | **409** | **406** | **388** *(**90** shipped)* | **5,841** | **2,210** | **56** |

> **Key Distinction:** Of the `409` `declared-only` rows, `19` are `deities:*` held strictly below `verified-implemented` by `validate-audit-catalogue.ts` guardrails, leaving **`390` promotable `declared-only` rows** (`219` spells, `103` feats, `20` items, `14` rules, `12` classes, `12` races, `10` psionic powers). Additionally, **`90` rows still sitting in `cartridge-primitive-missing`** (`75` feats, `7` psionics, `3` classes [`binder`, `shadowcaster`, `truenamer`], `3` spells [`animate_city`, `detect_taint`, `wish`], `2` items [`elixir_of_fire_breath`, `robe_of_scintillating_colors`]) plus **`2` `authorable-now` feats** (`sacredvow`, `rapidshot`) **already have shipped Tier-3 JSONs** from M220–M221C (all `153/153` Cartridge gaps are closed), making them high-leverage M222 promotions.

### 1.2 Audit Findings Across the `390` Promotable `declared-only` Entries

- **`spells` (`219`):** `1` entry declares empty effects (`air_walk.json` has `effectUnits: []` and empty `effectBundle`), `39` evidence records flag clause/targeting/range/domain discrepancies (e.g., *Mass Cure* domain lists or selective target caps, fixed ranges, form/field gaps), and `131` primarily lack live `executeDnD35eSpellCast` verification tests (`8` also have `sourceQuality !== 'complete'`).
- **`psionics` (`10`):** `aversion`, `body_adjustment`, `brain_lock`, `psionic_dominate`, `energy_current`, `fusion`, `microcosm`, `psionic_blast`, `psionic_teleport`, `tower_of_iron_will` (`9` cite clause/augmentation/UI discrepancies and/or lack live `manifestDnD35ePower` test citations).
- **`feats` (`103`):** `33` cite clause/wiring discrepancies, `99` lack live test verification (`applyCharacterCreationToPlayer` / live combat/skill/casting hooks), and `80` stem from partial source quality extracts in `compendium/feats/`.
- **`items` (`20`):** `14` exact/alias/related shipped item artifacts (`amulet_of_health_*`, `amulet_of_mighty_fists_*`, `bag_of_holding_*`, `boots_of_elvenkind`, `boots_of_speed`, `cloak_of_charisma_*`, `cloak_of_elvenkind`, `darkwood_buckler`, `gloves_of_dexterity_*`, `goggles_of_night`, `handy_haversack`, `headband_of_intellect_*`, `periapt_of_wisdom_*`) + `6` weapon/metamagic enhancement entries in `item_enhancements.json` (`flamingburst`, `holy`, `icyburst`, `metamagicempower`, `shock`, `shockingburst`, `unholy`) needing live equip/activation/enhancement verification.
- **`classes` (`12`):** `bard`, `ranger`, `totemist`, `arcane_archer`, `assassin`, `blackguard`, `dragon_disciple`, `duelist`, `dwarven_defender`, `eldritch_knight`, `loremaster`, `shadowdancer` (`2` clause discrepancies + `12` needing chronological `applyLevelUpToActor` / class-feature live tests).
- **`races` (`12`):** `human`, `tiefling`, `hill_giant`, `stone_giant`, `svirfneblin`, `hobgoblin`, `kobold`, `mind_flayer`, `minotaur`, `ogre`, `orc`, `troll` (`12` matched via `alias`, all `sourceQuality: partial` because `compendium/races/` `.html` subrace links are absent from disk).
- **`rules` (`14`):**
  - `6` living-world skill pages without active SPOC checks/verbs: `decipher_script` (also DC 20 in JSON vs. PHB DC 25/30), `forgery`, `gather_information`, `profession`, `sleight_of_hand`, `survival`.
  - `1` condition parity rule: `rules:conditions` (source enumerates `39` conditions vs. `32` in `DnD35ConditionId` in `src/rulesets/dnd35e/types/dnd35e.types.ts:163-195` vs. `34` JSON files in `public/data/rulesets/dnd35e/conditions/`, which already includes `aura_of_menace.json` and `golden_ice_ravage.json`).
  - `7` mechanics already largely backed by code needing live-pipeline test citations: `wealthandmoney`, `temporaryhitpoints`, `arcanespells`, `divinespells`, `magicschools`, `blindsightandblindsense`, `lowlightvision`.

### 1.3 Existing Tier-3 Inventory & Task 222.4 Bestiary / Livestock Diff

Current shipped Tier-3 JSON totals (`1,153` ruleset files on disk): `36` classes, `22` domains, `229` feats, `257` items, `15` maneuvers, `23` psionic powers, `91` races, `3` shadow mysteries, `55` skills, `4` soulmelds, `306` spells, `20` subtypes, `16` templates, `3` truename utterances, `2` vestiges, `34` conditions, `15` creature types, plus `15` `stage_tables.json` and `11` `species_compatibility.json`.

**Audit of the `91` existing `races/*.json` files:**
- Only `3 / 91` declare `rhdProgression.advancementByHd`; `18 / 91` declare `senses`; `67 / 91` declare `cr`.
- **`5 / 17` animals carry `automaticLanguages: ["common"]`** because `DnD35RaceDefinitionSchema` (`src/rulesets/dnd35e/types/system/creature_system.types.ts:380`) defaults `automaticLanguages` to `['common']`!
- Example statblock drift found during inspection: `wolf.json` lists `baseLandSpeedFt: 30` (SRD RAW is `50 ft`), omits `senses` (Low-light vision + Scent), and lacks its Bite's free Trip rider; `riding_dog.json` lacks `senses`, `cr`, `advancementByHd`, `feats`, `skillRanks`, and Trip rider.

**Missing Entries from `docs/MILESTONES.md` Task 222.4 Checklist:**
1. **Domestic Livestock, Beasts of Burden & Mounts (`14 / 15` missing):** Only `riding_dog` exists. Missing: `cow` (`cattle`), `sheep`, `goat`, `pig`, `chicken`, `mule`, `donkey`, `light_horse`, `heavy_horse`, `light_warhorse`, `heavy_warhorse`, `pony`, `war_pony`, `camel`. (`stage_tables.json` already defines `bovine`, `poultry`, `horse`; `species_compatibility.json` already defines `bovine_calf`, `chicken_clutch` — missing `ovine`, `caprine`, `porcine` lifecycle/breeding entries).
2. **Regional Wilderness Predators & Ecology (`12 / 27` missing):** `15` exist (`wolf`, `dire_wolf`, `black_bear`, `dire_bear`, `badger`, `eagle`, `owl`, `hawk`, `viper`, `giant_spider`, `owlbear`, `manticore`, `troll`, `ettin`, `hill_giant`). Missing: `rat_swarm` (requires `subtypes/swarm.json`), `brown_bear`, `boar`, `dire_boar`, `wolverine`, `giant_eagle`, `constrictor_snake`, `monstrous_scorpion`, `ankheg`, `bulette`, `griffon`, `wyvern`.
3. **Cultural & Dungeon Archetypes (`~12` missing):** `22` exist (`kobold`, `goblin`, `hobgoblin`, `bugbear`, `orc`, `gnoll`, `duergar`, `drow`, `gargoyle`, `minotaur`, `ogre`, `mind_flayer`, `wight`, `wraith`, `mummy`, `iron_golem`, `stone_golem`, `flesh_golem`, `clay_golem`, `balor`, `pit_fiend`, `marilith`). Missing: `lizardfolk`, `troglodyte`, `ogre_mage`, `vampire_spawn`, `mohrg`, `nightwalker` (Nightshade), and representative mid-CR Planar Outsiders (e.g., `lantern_archon`, `hound_archon`, `imp`, `quasit`, `bearded_devil`, `vrock`).

---

## 2. Console Generalization & Anti-Silo Trade-Off Check

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| Livestock & Mount Lifecycle / Husbandry Bridge | Existing `LifeCycleComponent`, `HusbandryComponent`, `ControllerLinkComponent` (`src/core/ecs/ecs_spawner.ts:524`) | Lets SRD `races/*.json` declare optional `stageTableId` + `defaultHusbandryProfile` so `hydrateDnD35eActor` automatically wires `LifeCycle` and `Husbandry` for M223 pastures without hand-authoring every entity template. | Keep `HusbandryComponent` / `LifeCycleComponent` unchanged in Tier 1; do **not** put D&D-specific aging/harvest rules or breed tables into `src/core/`. | **Bridge in Tier-2 `dnd35e_spawn_hydrator.ts` + optional fields on `DnD35RaceDefinitionSchema` (no Console silo)** |
| Swarm Mechanics (`rat_swarm`, future insect/bat/spider swarms) | Existing `DnD35SubtypeDefinitionSchema` (`subtypes/*.json`), `mitigateIncomingDamage`, Layer A tags, `StatModifier`, `immunities`/`vulnerabilities` | Adding a generic `incomingDamageMultipliers` (`{ effectTagsAny, multiplier }`) primitive to `damage_vitality.ts` + `subtypes/*.json` lets `subtypes/swarm.json` express Tiny half-weapon damage (`0.5x`), Fine/Diminutive immunity (`0x`), and `+50%` AoE vulnerability (`1.5x`) with zero swarm ID branching. | Do **not** build a bespoke Tier-1 Console `SwarmComponent` unless multi-tile swarm splitting/engulf mechanics require it later. | **Extend Tier-2 `mitigateIncomingDamage` with generic `incomingDamageMultipliers` + author `subtypes/swarm.json` in Tier 3** |
| Living-World Skill Uses (`Decipher Script`, `Forgery`, `Gather Information`, `Profession`, `Sleight of Hand`, `Survival`) | **NEW Tier-1 Console SPOC `executeDowntimeActivity`** (`src/systems/downtime_activity.system.ts`) + Tier-2 `living_world_skill_checks.ts` & `skill_verbs.ts` | Extracting atomic time advancement (`advanceWorldTimeBulk`), currency delta (`addEntityCurrency`), satiation gain (`applySatiationGain`), `MemoryComponent.knowledge` grants, and witness `recordCrimeBounty` into `executeDowntimeActivity` prevents duplicate multi-system glue across all downtime verbs while keeping D&D DC/gp/time tables strictly in Tier-2 Cartridge. | Do **not** move D&D-specific skill DC tables (`Gather Information` 1d4+1 hours / 1d10 gp, `Survival` foraging DC 10) into Tier-1 Console. | **Create Tier-1 `executeDowntimeActivity` SPOC + Tier-2 `living_world_skill_checks.ts` wired into `skill_verbs.ts`** |
| Condition Enumeration Parity (`rules:conditions` `32` vs `34` vs `39`) | Existing Tier-1 `StatusEffectsComponent`, `DEFAULT_CONDITION_FLAGS` (`status_condition_semantics.ts`), `ConditionFlagDefinitionSchema` + Tier-2 `DnD35ConditionId` | Extending Tier-1 `ConditionFlagDefinitionSchema` (`causesForcedFlee`, `grantsInvisibility`) and `DEFAULT_CONDITION_FLAGS` (`invisible`, `cowering`, `forced_flee`, `knocked_down`) lets rulesets express all 14 missing SRD conditions (`cowering`, `invisible`, `knocked_down`, `disabled`, `dying`, `dead`, etc.) declaratively via `conditions/*.json` without string checks. | Keep `StatusEffectsComponent` generic; zero D&D condition names hardcoded in Console systems. | **Extend Tier-1 `DEFAULT_CONDITION_FLAGS` + Tier-2 `DnD35ConditionId` (all 14 SRD IDs) + Tier-3 `conditions/*.json`** |
| Audit Re-Audit & Promotion Workflow (`222.5`) | Existing `lane_patch.ts`, `refreshCompletedRowLineage()`, `audit-dnd35e-corpus.ts`, `validate-audit-catalogue.ts` | Deterministic promotion + pending-regression guard + freshness gate guarantees M222 content additions promote cleanly without losing any of the `9,473` completed reviews. | Keep `compendium/` immutable unless explicit backfill is requested; keep all audit scripts under `scripts/`. | **Reuse & extend existing `scripts/` audit pipeline** |

---

## 3. Existing Primitives & Fragmentation Audit (SPOC)

All M222 remediation and intake work routes through established canonical SPOCs—**zero parallel pipelines** are needed:
- **Spells & Effects:** `executeDnD35eSpellCast` (`src/rulesets/dnd35e/magic/spell_cast_resolver.ts`) and all 27 unit dispatchers in `spell_cast_effects.ts` / `spell_cast_units.ts`.
- **Psionics:** `manifestDnD35ePower` (`src/rulesets/dnd35e/magic/psionics_resolver.ts`), `psionic_focus.ts`, `metapsionic_resolver.ts`.
- **Character Build & Level-Up:** `applyCharacterCreationToPlayer` / `applyLevelUpToActor` (`src/rulesets/dnd35e/builder/`, `level_ledger.ts`) + `dnd35e_dag_adapter.ts`.
- **Creature Hydration & Advancement:** `hydrateDnD35eActor` (`src/rulesets/dnd35e/cartridge/dnd35e_spawn_hydrator.ts`), `aggregateRaceTraits` (`src/rulesets/dnd35e/races.ts`), `creature_advancement.ts`, `applyCreatureTemplate` (`src/rulesets/dnd35e/templates.ts`).
  - *Fragmentation/Bug Found:* `DnD35RaceDefinitionSchema.automaticLanguages` defaults to `['common']`, causing mindless or non-vocal creatures (5 of 17 animals) to inherit Common when omitted; hydrator/races must respect `creatureType.hasIntelligenceScore` / `nonVocalEvenWhenIntelligent` (already defined on `DnD35CreatureTypeEngineSchema:439,457`) or explicit `[]`.
- **Skills:** `resolveDnD35eSkillVerb` (`src/rulesets/dnd35e/skill_verbs.ts`), `specialized_skill_checks.ts` (`skills/`), `dungeon_skill_verbs.ts`, `social_combat_skill_verbs.ts`. Missing living-world task resolvers (`decipher_script`, `forgery`, `gather_information`, `profession`, `sleight_of_hand`, `survival`) belong directly inside `skills/specialized_skill_checks.ts` + `skill_verbs.ts`.
- **System Content Registration:** `system_content_files.ts`, `system_content_feat_ids.ts`, `system_content_item_ids.ts`, `system_content_spell_ids.ts` (enforced 100% by `run-validator.ts`'s `1,153` disk-parity check).
- **Audit Promotion Pipeline:** `scripts/audit-dnd35e-corpus/lane_patch.ts`, `refreshCompletedRowLineage()`, `scripts/audit-dnd35e-corpus.ts`, `scripts/validate-audit-catalogue.ts`.

---

## 4. Three-Tier & Declarative Purity Check ("New Content Mod" Litmus Test)

- **Tier 1 — Core Console (`src/core/`, `src/systems/`, `src/types/`):** Zero new game silos required; reuses `LifeCycleComponent`, `HusbandryComponent`, `ControllerLinkComponent`, `StatusEffectsComponent`, and `ResourcePoolComponent`.
- **Tier 2 — Ruleset Cartridge (`src/rulesets/dnd35e/`):** Only ruleset-generic infrastructure improvements:
  1. Generic skill-task math/DC helpers in `specialized_skill_checks.ts` & `skill_verbs.ts`.
  2. `DnD35ConditionId` union parity with SRD conditions.
  3. Optional declarative `stageTableId` / `defaultHusbandryProfile` passthrough on `DnD35RaceDefinitionSchema` -> `dnd35e_spawn_hydrator.ts`, plus honoring `nonVocalEvenWhenIntelligent` / `!hasIntelligenceScore` so non-speaking animals don't auto-speak Common.
  4. Registration of new Tier-3 JSON IDs in `system_content_files.ts` & `system_content_*_ids.ts`.
- **Tier 3 — System Content (`public/data/rulesets/dnd35e/*.json`):** 100% of remediated spells, psionic powers, feats, items, classes, races, subtypes (`swarm.json`), conditions, stage tables, and species compatibility rules live in pure JSON.
- **"New Content Mod" Litmus Test:** Passes with **zero** content-ID branches—if a campaign author adds a brand-new animal, mount, swarm, feat, or spell tomorrow via JSON, `dnd35e_spawn_hydrator.ts`, `executeDnD35eSpellCast`, and `system_content_files` (for ruleset mod bundles) handle it declaratively without TypeScript rule branches.

---

## 5. Cascading Effects Map (`Upstream / Downstream / Lateral`)

| Change | Upstream | Downstream | Lateral |
| :--- | :--- | :--- | :--- |
| New/updated Tier-3 `.json` files (`spells/`, `feats/`, `items/`, `classes/`, `psionic_powers/`, `races/`, `subtypes/`, `conditions/`) | Authors / IDs in `system_content_files.ts` and `system_content_{feat,item,spell}_ids.ts` | `getDnD35SystemContent()` Zod load-time validation, `run-validator.ts` (`1,153`+ ruleset disk parity), `campaign_link_auditor.ts`, character builder & Quickcast UIs | `audit/*.jsonl` artifact matching (`audit-dnd35e-corpus.ts`) & `reverse-gaps.jsonl`; `default` campaign showcase entities/spells if referenced |
| `DnD35RaceDefinitionSchema` optional `stageTableId` & `defaultHusbandryProfile` + animal Common-language guard | `races/*.json`, `stage_tables.json` | `hydrateDnD35eActor` (`dnd35e_spawn_hydrator.ts`), `language_comprehension.ts`, `LifeCycle` / `Husbandry` spawn hydration | M223 homestead pastures & wild ecology spawns; `stage_tables.json` & `species_compatibility.json` additions (`ovine`, `caprine`, `porcine`) |
| `DnD35ConditionId` parity + `conditions/*.json` | `dnd35e.types.ts`, `spell_system.types.ts` / feat/spell JSONs | Exhaustive `switch` checks across `condition_registry.ts`, `status_condition_semantics.ts`, HUD badges (`assertNever`) | Editor condition dropdowns derived from canonical schema enums |
| Generic living-world skill check helpers (`decipher_script`, `forgery`, `gather_information`, `profession`, `sleight_of_hand`, `survival`) | `skills/*.json` (e.g., `decipher_script.json` DC fix), `ApplyIntent` / dialogue checks | `specialized_skill_checks.ts`, `skill_verbs.ts`, UI verb menus (`getDnD35eValidVerbsForTarget`) | `rules.jsonl` promotion for the 6 `declared-only` skill rows |
| Task 222.5 Re-Audit & Ledger Promotion (`audit/*.jsonl`) | Completed live-pipeline test suites & remediated Tier-3 artifacts | `refreshCompletedRowLineage()` -> `audit-dnd35e-corpus.ts` -> `lane_patch.ts` promotions -> `validate-audit-catalogue.ts` (with `0 pending` regression guard) | `VALIDATION.md`, `REVERSE_GAPS.md`, `RULES_AND_PRIMITIVES.md`, `MILESTONES.md`, `CLASSES.md`, `SPELLS.md` |

---

## 6. Task-Specific Research Considerations *(Self-Extending)*

1. **Audit Lineage Ordering Invariant:** During Wave 221C commit `2b2df4353`, running `audit-dnd35e-corpus.ts` *before* `refreshCompletedRowLineage()` caused `applyAuditReviewLineage` to reset `9,423` completed rows to `pending`. Commit `7aff862c6` restored all `9,473` reviews and added a hard `0 pending` gate to `validate-audit-catalogue.ts`. For M222.5, **always** run `refreshCompletedRowLineage()` first whenever `.ts` files change, then `audit-dnd35e-corpus.ts`, then apply curated promotions via `lane_patch.ts`!
2. **Schema Default Pollution on Non-Intelligent / Animal Races:** `DnD35RaceDefinitionSchema` (`creature_system.types.ts:380`) defaults `automaticLanguages` to `['common']`. Fixing `wolf.json`, `riding_dog.json`, and authoring `14` domestic livestock/mounts + `12` predators requires explicit `automaticLanguages: []` on animals/vermin/oozes AND honoring `nonVocalEvenWhenIntelligent` / `!hasIntelligenceScore` in `races.ts` / `dnd35e_spawn_hydrator.ts` so `common` isn't silently injected.
3. **High-ROI Quick-Win Promotions (`90` Shipped Artifacts + `19` Deity Guardrail):** `90` rows in `cartridge-primitive-missing` + `2` in `authorable-now` already have Tier-3 JSON files shipped in M220–M221C, and all `153/153` Cartridge gaps are now closed. M222 can promote both the `390` promotable `declared-only` entries and those `90` shipped artifacts cleanly—while preserving `0` `verified-implemented` on `deities:*` (enforced by `validate-audit-catalogue.ts`).
4. **Bestiary Intake (`races/*.json`) vs. Immutable `compendium/monsters/` Stubs:** All `975` files under `docs/dnd35e/corpus/compendium/monsters/` are <=30-line extraction stubs (`sourceQuality: stub` -> `source-blocked`). Keeping `compendium/monsters/` untouched as an extracted corpus mirror while authoring full canonical SRD statblocks in `public/data/rulesets/dnd35e/{races,templates,subtypes}/` matches our project invariant ("corpus is reference material, not an implementation claim")—unless the user explicitly opts to backfill `compendium/monsters/` too.
5. **Parallel Test Cold-Load Budget (`5000ms` vs. `--timeout 15000`):** Under heavy 4x parallel `bun test` load, cold-loading `getDnD35SystemContent()` (now `1,153+` JSON files) inside many new `.test.ts` files can risk `5000ms` timeouts. Batching M222 live-pipeline tests by logical family/domain (loading `DnD35SystemContent` **once per test file** in a shared module/beforeAll helper rather than per test case) keeps runtime fast and avoids cold-load timeouts.

---

## 7. Confirmed Phase 1 Decisions (`Q1`–`Q5`)

1. **Q1 — Sub-Wave Execution Structure *(Confirmed)*:** Execute Milestone 222 across **7 sequential sub-waves**: `222A` (Tier-1/Tier-2 Q4 Primitives + Task 222.1 `219` spells & `10` psionic powers), `222B` (Task 222.2 `103` feats, `20` items, `12` classes, `12` races, `14` rules + `90` already-shipped M220–M221C artifacts + `2` shipped `authorable-now` feats), `222C-1` (`175` `authorable-now` spells & `19` psionics), `222C-2` (`105` remaining `authorable-now` feats & `63` items), `222C-3` (`22` `authorable-now` classes & `2` rules), `222D` (Task 222.4 SRD Bestiary, Domestic Livestock, Mounts, Swarm & `compendium/monsters/` backfill), and `222E` (Task 222.5 Full Corpus Re-Audit & Ledger Promotion).
2. **Q2 — Scope for Task 222.3 (`406` `authorable-now`) *(Confirmed — Option B)*:** Exhaustive intake of all remaining `authorable-now` entries (`175` spells, `19` psionics, `107` feats [2 already shipped + 105 authored], `63` items, `22` classes, `2` rules), split cleanly across `222B` / `222C-1` / `222C-2` / `222C-3` (with `18` `authorable-now` deities ready for M223 campaign pantheons per the 0-verified-deities guardrail).
3. **Q3 — Scope for Task 222.4 (`compendium/monsters/` Stubs) *(Confirmed — Option B)*:** Author `~38` new SRD `races/*.json`, fix drifted animal JSONs, add `subtypes/swarm.json` + `ovine`/`caprine`/`porcine` stage/compatibility rules, **AND** upgrade `scripts/audit-dnd35e-corpus/source_inventory.ts` (`extractMonsterEntries`) + backfill canonical SRD statblock markdown into matching `docs/dnd35e/corpus/compendium/monsters/**/*.md` files so M222.5 promotes them out of `source-blocked`.
4. **Q4 — Tier-1 Console & Tier-2 Cartridge Extensions *(Confirmed with Console Primitives)*:** Ship **new Tier-1 Console SPOC `executeDowntimeActivity`**, extend **Tier-1 `ConditionFlagDefinitionSchema` / `DEFAULT_CONDITION_FLAGS`** + **Tier-2 `DnD35ConditionId` (`14` SRD conditions)** + `conditions/*.json`, add **generic Tier-2 `incomingDamageMultipliers`** (`damage_vitality.ts` / `subtypes/swarm.json`), extend **Tier-2 `DnD35RaceDefinitionSchema` (`stageTableId`, `defaultHusbandryProfile`, non-vocal animal language guard)**, and add **Tier-2 `living_world_skill_checks.ts`**.
5. **Q5 — `12` `declared-only` Races (`sourceQuality: partial`) *(Confirmed)*:** Verify all 12 shipped SRD races (`human`, `tiefling`, `orc`, `troll`, etc.) against full SRD traits in live hydration/creation tests and promote them to `verified-implemented` (documenting the missing legacy `.html` subrace-link quirk in evidence).

---

# Wave `222C-3` Phase 1 Research — `22` `authorable-now` Classes, `47` UA Variant Races, Supporting Feats, Epic Scaling & Spell Lists

> **Status:** Wave `222C-3` Phase 1 Research Complete — Ready for User Confirmation (`AGENTS.md` §1 Gate before Phase 2 `./docs/implementation_plan.md`).

## Wave `222C-3` Checklist (`AGENTS.md`)

- [x] **Console Generalization & Anti-Silo Trade-Off Check (§9):** Evaluated Armored Mage ASF exemptions, `'spontaneous_full_list'`, `spellListAliasIds`, dual-ability casting (`saveDcAbility` & `bonusSlotsAbility`), domain-known casting (`addsDomainSpellsToKnown`), `Warmage Edge` (`spell_damage`), `Weapon Aptitude` (`effectiveClassLevelContribution`), `bonusFeatPoolIgnorePrerequisites` & feat-category/tag pool filtering, `Divine Strike` (`critImmunityBypassTags`), `Ranged Precision` / `Close Combat Shot` / `Extended Precision`, `High Arcana` slot sacrifice, `Wonderworker` bonus-slot allocation, and SRD `HD >= 21` Epic Attack/Save progression (`Legendary Dreadnought`).
- [x] **Existing Primitives & Fragmentation Audit (SPOC) (§10):** Audited `collectEquippedArcaneSpellFailure`, `resolveSpellLevelForActorClass` / `getSpellLevelForClass`, `spell_cast_effects.ts` (`case 'damage'`), `dnd35e_ranged_adapter.ts`, `builder_feats.ts`, `tactical_deck.system.ts` / `initiator.ts`, `incarnum.ts`, `resolvePrecisionDamageOnHit`, `aggregateProgressionChassis`, `class_race_validator.ts`, and ID registries.
- [x] **Three-Tier & Declarative Purity Check (§11):** Mapped Tier 1 Console (`0` edits) vs. Tier 2 Cartridge generic extensions vs. Tier 3 JSON (`22` classes + `47` UA races + `31–33` feats + `222C-3c` `spells/*.json` tags) against the **"New Content Mod" Litmus Test**.
- [x] **Cascading Effects Map (`Upstream / Downstream / Lateral`) (§12):** Mapped `CLASS_IDS` / `RACE_IDS` / `FEAT_IDS`, `run-validator.ts`, spellbook/prereq builders, combat/ranged adapters, `rules.jsonl:223` evidence wording, and `222E` audit promotions.
- [x] **Task-Specific Research Considerations *(Self-Extending)* (§13):** Incorporated all confirmed user rulings (11/11 class split, HoH RAW `Archivist` & `d6` Hit Dice, `ua_aquatic_elf`, mandatory `HD >= 21` Epic BAB/Save for `Legendary Dreadnought`, supporting feats, and `222C-3c` spell-list tagging) plus verified `0` blockers remain except confirming timing of the `"16"` -> `"10"` string patch in `audit/rules.jsonl:223`.

---

## 8. Ground-Truth Corpus Inventory (`22` Classes, `47` Variant Races, `31+2` Supporting Feats & `4` Class Spell Lists)

### 8.1 All `11` Base Classes (`docs/dnd35e/corpus/compendium/classes/base/`)

Querying `docs/dnd35e/corpus/catalogue/audit/classes.jsonl` (`readiness === 'authorable-now'`) confirms an **exact 11 / 11 split**: **11 Base Classes** and **11 Prestige Classes** (`22` total). *(Confirmed by `audit/classes.jsonl`: `Dragon Shaman` is `composition-required`, not `authorable-now`.)*

| # | ID | Class *(Source)* | HD | BAB | Good Saves | Skills | Align / Proficiencies | Casting / Subsystem Highlights & Tier-2 Needs |
| :-: | :--- | :--- | :-: | :-: | :--- | :-: | :--- | :--- |
| 1 | `archivist` | Archivist *(HoH)* | d6 | 1/2 | Fort, Will | `4+Int` | Any; Simple; Light + Medium armor *(no shields)* | Divine `spellbook_scribed` (`spellListAliasIds: ["cleric"]`); **HoH RAW:** `castingKeyAbility: "int"` (save DCs & max spell level) + optional **`bonusSlotsAbility: "wis"`** (bonus spells/day). Dark Knowledge (`Int` check + ally buffs), Lore Mastery, Still Mind, Bonus Feats (10, 20). |
| 2 | `beguiler` | Beguiler *(PHB II)* | d6 | 1/2 | Will | `6+Int` | Any; Simple + Hand Xbow/Rapier/Shortbow/`short_sword`; Light armor | Arcane **`spontaneous_full_list`** (`Int`; **`52`** on-disk `spells/*.json` matches in `222C-3c`). Armored Mage (Light), Trapfinding, Cloaked Casting (+1/+2 DC, +2/+4/auto vs SR when denied Dex), Surprise Casting, Silent/Still Spell, Advanced Learning (3/7/11/15/19). |
| 3 | `duskblade` | Duskblade *(PHB II)* | d8 | Full | Fort, Will | `2+Int` | Any; Simple + Martial; Light -> Medium (Lv4) -> Heavy shields (Lv7) | Arcane `spontaneous_known` (`Int`; **`37`** matches in `222C-3c`). Armored Mage progressive (`light` -> `medium` -> `heavy` + shields), Arcane Attunement, Combat Casting (Lv2), **Arcane Channeling** (reuses existing `channel_spell.ts` SPOC; standard Lv3 -> full attack Lv13), Quick Cast (1–3/day), Spell Power (+2..+5 vs SR). |
| 4 | `favoredsoul` | Favored Soul *(CD)* | d8 | 3/4 | Fort, Ref, Will | `2+Int` | Any; Simple + Deity's Favored Weapon; Light, Medium, Shields | Divine `spontaneous_known` (`spellListAliasIds: ["cleric"]`): `castingKeyAbility: "cha"` (bonus slots & max level) + **`saveDcAbility: "wis"`** (save DCs). Deity's Weapon Focus (Lv3), Energy Resistance 10 (5/10/15), Weapon Specialization (Lv12, ignores Fighter 4), Wings (Lv17, fly 60ft), DR 10/cold iron or silver (Lv20). |
| 5 | `incarnate` | Incarnate *(MoI)* | d6 | 1/2 | Fort, Will | `2+Int` | **Exact 1 neutral axis** (`["NG","LN","CN","NE"]`); Simple; Light + Medium armor, Shields | Meldshaper (`meldshaperProfile` already in `incarnum.ts:187`: 2–9 soulmelds, 1–26 essentia, 1–5 binds Crown..Soul), Incarnum Radiance, Rapid Meldshaping, Expanded Soulmeld Capacity, Perfect Meldshaper, True Incarnation (`type:outsider`). (`4` soulmelds on disk.) |
| 6 | `jesterbase` | Jester (base) *(DC)* | d6 | 3/4 | Ref, Will | `6+Int` | Nonlawful (`["NG","CG","N","CN","NE","CE"]`); Simple + Whip/Sap/Rapier/Shortbow/`short_sword`; None | Arcane `spontaneous_known` (`Cha`; **`51`** matches in `222C-3c`). Jester's Performance (Inspire Courage, Fascinate, Buffoonery, Taunt, Scathing Wit), Deflect Arrows (Lv2), Evasion (Lv7), Snatch Arrows (Lv10), Jester's Audacity (+Cha to AC unarmored/no shield). |
| 7 | `mystic` | Mystic *(DLCS)* | d8 | 3/4 | Will | `2+Int` | Any; Simple; Light, Medium, Shields *(no tower)* | Divine `spontaneous_known` (`Wis`, `spellListAliasIds: ["cleric"]`), **`addsDomainSpellsToKnown: true`** (`grantsDomainCount: 1`: domain spells added to `spellsKnown` + domain power; Sun domain grants Turn Undead). |
| 8 | `soulborn` | Soulborn *(MoI)* | d10 | Full | Fort | `2+Int` | **Alignment extreme** (`["LG","CG","LE","CE"]`); Simple + Martial; Light, Medium, Heavy, Shields | Meldshaper from **Lv4** (`CL = floor(level/2)` -> `meldshaperProfile` Lv1–3 have `0` soulmelds/0 binds), Smite Opposition (1/5/10/15/20), Incarnum Defense (Lv2), **Bonus Incarnum Feat (3/7/11)** *(needs core MoI Incarnum feats — see §13.1)*, **Share Incarnum Defense (Lv9/13/17)**, Timeless Body (Lv17). |
| 9 | `swordsage` | Swordsage *(ToB)* | d8 | 3/4 | Ref, Will | `6+Int` | Any; Simple + Martial *(light melee)*; Light armor *(no shields)* | Initiator (`refreshPolicy: 'action_recovery'` full-round; already in `tactical_deck.system.ts:37` + `initiator.ts:207`). `(6+Int)x4` Lv1 skills confirmed. 6 disciplines, Quick to Act (+1..+5 init), Discipline Focus (Weapon Focus / Insightful Strike Wis-to-dmg / Defensive Stance +2 saves), AC Bonus (+Wis in light/no armor), Sense Magic, Evasion (Lv9), Dual Boost (Lv20). |
| 10 | `warblade` | Warblade *(ToB)* | d12 | Full | Fort | `4+Int` | Any; Simple + Martial; Light, Medium, Shields *(no tower)* | Initiator (`action_recovery` swift + melee attack). Battle Clarity (+Int to Ref, not flat-footed), **Weapon Aptitude** (`effectiveClassLevelContribution`: `warbladeLevel - 2` counts as Fighter for feats), Uncanny/Improved Uncanny Dodge, Battle Ardor/Cunning/Skill/Mastery, Bonus Feats (5/9/13/17), Stance Mastery (Lv20). |
| 11 | `warmage` | Warmage *(CArc)* | d6 | 1/2 | Will | `2+Int` | Any; Simple; Light -> Medium armor (Lv8), Light shields | Arcane **`spontaneous_full_list`** (`Cha`; **`50`** matches in `222C-3c`). Armored Mage (`light` -> `medium` + light shields), **Warmage Edge** (`+Int` via `target: 'spell_damage'` on HP-damaging spells in `spell_cast_effects.ts`), Sudden Empower/Enlarge/Widen/Maximize (7/10/15/20), Advanced Learning (3/6/11/16). |

### 8.2 All `11` Prestige Classes (`docs/dnd35e/corpus/compendium/classes/prestige/`)

| # | ID | Class *(Source)* | HD | BAB | Good Saves | Lvls | Skills | Exact Prerequisites & Key Mechanical Features |
| :-: | :--- | :--- | :-: | :-: | :--- | :-: | :-: | :--- |
| 12 | `archmage` | Archmage *(DMG/SRD)* | d4 | 1/2 | Will | `5` | `2+Int` | **Prereq:** Know(arcana) 15, Spellcraft 15, Skill Focus(Spellcraft), Spell Focus (x2 schools), 7th-lvl arcane spells (`maxSpellLevel >= 7` + 5th+ in 5 schools). **5/5 `+1` arcane CL.** **Features:** High Arcana (permanent slot sacrifice for Spell Power +1 CL, Arcane Reach 30/60ft, Mastery of Elements/Shaping/Counterspelling, Arcane Fire, SLA). |
| 13 | `forestreeve` | Forest Reeve *(CC)* | d10 | Full | Ref | `5` | `4+Int` | **Prereq:** BAB +5, Know(nature) 2, Listen 4, Spot 4, Survival 6, Endurance, Track. **Features:** Earth's Defender (+1/+2/+3 temp weapon enhancement), Fast Movement +10ft, Nature's Rejuvenation 1–3/day, Woodland Stride, Swift Tracker, Camouflage, Whispers of the Forest. |
| 14 | `fortunesfriend` | Fortune's Friend *(CSc)* | d6 | 1/2 | Ref | `5` | `6+Int` | **Prereq:** BAB +3, any skill 8, any Luck feat (`has_tag: 'feat_category:luck'`). **2/5 `+1` any casting (Lv2, Lv4).** **Features:** Easy Luck, Extra Fortune (+1/+2/+3 luck rerolls/day), More Luck than Skill (+level luck skills), Bonus Luck Feat (2/4), Fortune's Favorite (+level luck saves), Lucky Strike (+level luck attacks). |
| 15 | `jobber` | Jobber *(DrMag)* | d6 | 3/4 | Ref, Will | `5` | `6+Int` | **Prereq:** Race Halfling, BAB +3, Appraise 4, Diplomacy 6, Gather Info 4, Alertness *(plus literate / non-Barbarian guard)*. **Features:** Favored Mark (+2/+4/+6 social vs race), Friendly Smile (+5 Diplomacy), Sneak Attack +1d6/+2d6 (2/4), Hide in Plain Sight, Fast Friend, Detect Wealth, Seal the Deal. |
| 16 | `legendarydreadnought` | Legendary Dreadnought *(Epic/SRD)* | d12 | **+0** *(Epic)* | **+0** *(Epic)* | `10` | `2+Int` | **Prereq:** **`BAB +23`**, Intimidate 15, Combat Reflexes, Great Cleave, Improved Bull Rush, Improved Critical. **Features:** Unstoppable +20 (1/6), Unmovable +20 (2/7), Shrug off Punishment +12 HP (3/8), Thick Skinned stacking DR 3/- (4/9), **Bonus Epic Feat (5/10)**. *(Requires `HD >= 21` Epic BAB/Save — §8.3.)* |
| 17 | `mamluk` | Mamluk *(DrMag)* | d12 | Full | Fort | `10` | `2+Int` | **Prereq:** Lawful, BAB +5, Base Fort +4, Know(history) 4, Survival 4, Great Fortitude, Toughness. **Features:** Hardened (heat res + full speed medium armor), Authority, Endurance (Lv3), Rally +1/+2/+3 (3/6/9), Iron Focus (+4 vs fear), Toughness (Lv5), Zealot (+2 vs mind/sleep/paralysis/stunning/death), War-Hardened (full speed heavy armor), Diehard (Lv8), Desert Survivor, Fanaticism DR 2/-. |
| 18 | `orderofthebowinitiate` | Order of the Bow Initiate *(CW)* | d8 | Full | Ref, Will | `10` | `2+Int` | **Prereq:** BAB +5, Craft(bowmaking) 5, Know(religion) 2, Point Blank Shot, Precise Shot, Rapid Shot, Weapon Focus (bows). **Features:** **Ranged Precision** (+1d8..+5d8 standard action within 30ft), **Close Combat Shot** (no ranged AoO in threatened square), Greater Weapon Focus (Lv4), **Sharp-Shooting** (Lv6), **Extended Precision** (60ft at Lv10). |
| 19 | `ronin` | Ronin *(CW)* | d10 | Full | Fort | `10` | `2+Int` | **Prereq:** Nonlawful, BAB +6, Exotic Weapon Proficiency (`bastard_sword`). **Features:** Infamy (-4 Cha vs authority), Sneak Attack +1d6..+4d6 (1/4/7/10), Banzai Charge (trade AC up to BAB for melee damage on charge), **Bonus Feat (5/9)** from 12-feat archery/mounted pool *(all 12 already on disk)*, Ex-Samurai recovery. |
| 20 | `skullclanhunter` | Skullclan Hunter *(MH)* | **d6** *(RAW)* | 3/4 | Ref, Will | `10` | `6+Int` | **Prereq:** Any Good, Know(religion) 8, Turn Undead, Sneak Attack +2d6. **Features:** Track Undead, **Divine Strike** (Lv2: Sneak Attack damages Undead via `critImmunityBypassTags: ['type:undead']`), Immunities (undead fear Lv3, disease Lv4, paralysis Lv7, ability dmg/drain Lv8, energy drain Lv10), Protection from Evil (Lv4), Sneak Attack +1d6/+2d6/+3d6 (3/6/9), **Sword of Light** (Lv5, overcome undead DR), **Sword of Darkness** (Lv9, ghost touch). |
| 21 | `urbansavant` | Urban Savant *(City)* | d6 | 1/2 | Ref, Will | `10` | `4+Int` | **Prereq:** Know(dungeoneering/local/nature) 8 in one & 2 in others, **`Favored` (`favored.json`)**, Bardic Knowledge or Know(history) 2. **9/10 `+1` arcane casting (Lv1–9).** **Features:** Armored Mage (light), Urban Savvy (Strengths/Weaknesses/Methods/+1d6..+3d6 dmg/True Nature), Urban Empathy, Continuing Education +1..+3, Eyes of the City (LLV), Pierce Deception. |
| 22 | `wonderworker` | Wonderworker *(BoED)* | **d6** *(RAW)* | 1/2 | Will | `3` | `4+Int` | **Prereq:** Any Good, Base Will +5, any 1 Exalted feat + (`Servant of the Heavens` OR `Knight of Stars` OR `Favored of the Companions`), 3rd-lvl spells or powers. **Features:** Bonus Exalted Feat (1/2/3), **Bonus Spells per Day** (+1/+2/+1 Arcane or +2/+3/+2 Divine across existing castable levels, max +1 to highest level; no +CL increase). |

### 8.3 Proof That Epic Attack & Save Progression Is Mandatory for `Legendary Dreadnought`

- `docs/dnd35e/corpus/compendium/classes/epic/epic-prestige-classes.md` (`Legendarydreadnought.md:35`) requires **`Base Attack Bonus: +23`**.
- All non-epic 1–20 class tracks cap at **`+20` BAB** (`1/1` progression over 20 HD).
- Currently, `aggregateProgressionChassis` (`src/rulesets/dnd35e/progression.ts:134–189`) sums `row.bab`, `row.fortSave`, `row.refSave`, `row.willSave` with **no** Epic progression rule, while `Legendary Dreadnought` rows legitimately carry `0` BAB / `0` saves (and `class_race_validator.ts:46–57` already accepts `[0]` rows where `row.bab >= prev.bab`).
- **Conclusion:** Deferring Epic progression would make `Legendary Dreadnought` **mathematically unreachable** in live level-up creation! Wave `222C-3a` MUST wire SRD Epic Attack Bonus (`+floor((HD - 19) / 2)` for `HD >= 21`: `+1` at Lv21, `+2` at Lv23, **`+3` at Lv25 -> total BAB `+23`**) and SRD Epic Save Bonus (`+floor((HD - 20) / 2)` for `HD >= 22`: `+1` at Lv22, `+2` at Lv24...) into `aggregateProgressionChassis`, strictly keeping `MAX_ITERATIVE_ATTACKS = 4` (`progression.ts:17`).

### 8.4 All `47` UA Variant Races (`10` Elemental + `37` Environmental) & `"16"` Doc Discrepancy

1. **`rules.jsonl:223` Discrepancy Audit:** Searching `docs/dnd35e/corpus/catalogue/audit/rules.jsonl` confirms **line 223** (`rules:unearthedelementalvariants`) is the **sole** place claiming `"16 variant-race JSON files"`. `unearthed-elemental-variants.md` (346 lines, read in full) defines **exactly `10` Elemental Variant races**, and `scripts/validate-audit-catalogue/domain_entries.ts` checks lineage fingerprints/schema rather than hashing `evidence`.
2. **Elemental Variants (`10` races in `unearthed-elemental-variants.md`):**
   - **Air (`2`):** `air_gnome`, `air_goblin` (`-2 Con/+2 Dex` adjustments, Wind-Borne/Air Mastery/Breathless traits, Air subtype traits where stated).
   - **Earth (`2`):** `earth_dwarf`, `earth_kobold` (Earth subtype/Stability/stonecraft/ability shifts per UA p.17).
   - **Fire (`3`):** `fire_elf`, `fire_half_elf` *(UA p.17: +1 atk vs Water creatures, +2 vs cold, -2 vs fire; no full Fire subtype traits)*, `fire_hobgoblin`.
   - **Water (`3`):** `water_half_orc` *(UA p.18: aquatic/water atk/save modifiers only, no Water subtype)*, `water_halfling`, `water_orc`.
3. **Environmental Variants (`37` races in `unearthed-environmental-variants.md`):**
   - **Aquatic (`10`):** `aquatic_dwarf`, **`ua_aquatic_elf`** *(confirmed ID; UA p.10 specifically has **no gills** & **no Aquatic subtype**, swim speed = land speed, Hold Breath, surface-elf weapon profs)*, `aquatic_gnome`, `aquatic_goblin`, `aquatic_half_elf`, `aquatic_half_orc`, `aquatic_halfling`, `aquatic_human`, `aquatic_kobold`, `aquatic_orc`.
   - **Arctic (`9`, no human):** `arctic_dwarf`, `arctic_elf`, `arctic_gnome`, `arctic_goblin`, `arctic_half_elf`, `arctic_half_orc`, `arctic_halfling`, `arctic_kobold`, `arctic_orc`.
   - **Desert (`9`, no human):** `desert_dwarf`, `desert_elf`, `desert_gnome`, `desert_goblin`, `desert_half_elf`, `desert_half_orc`, `desert_halfling`, `desert_kobold`, `desert_orc`.
   - **Jungle (`9`, no human):** `jungle_dwarf`, `jungle_elf`, `jungle_gnome`, `jungle_goblin` *(climb 20ft + Dex for Climb)*, `jungle_half_elf`, `jungle_half_orc`, `jungle_halfling` *(Poison Use, Craft(poisonmaking) -> Craft)*, `jungle_kobold`, `jungle_orc`.

### 8.5 Supporting Tier-3 Dependencies (`31+2` Feats, ToB Maneuvers, Incarnum & Dedicated `222C-3c` Spell Lists)

1. **Verified On-Disk Feat Inventory (`330` feats total) -> `31` Missing + `2` Wonderworker OR-Branch Feats (`33`):**
   - **Already On Disk:** `armor_skin`, `great_constitution`, `great_strength`, `servant_of_the_heavens` (Exalted), `lucky_start` (`featCategory: 'general'`, `grantedTags: ['feat_category:luck']`), **all `15` Exalted feats** (`Wonderworker`), **all `12` `Ronin` bonus feats**, **`13/19` `Warblade` bonus feats**, plus core prereq feats (`skill_focus`, `spell_focus`, `endurance`, `track`, `alertness`, `combat_reflexes`, `great_cleave`, `improved_bull_rush`, `improved_critical`, `great_fortitude`, `toughness`, `point_blank_shot`, `precise_shot`, `rapid_shot`, `weapon_focus`, `greater_weapon_focus`, `exotic_weapon_proficiency`, `combat_casting`, `weapon_specialization`, `deflect_arrows`, `snatch_arrows`, `diehard`, `silent_spell`, `still_spell`).
   - **Author in `222C-3b` (all corpus `.md` sources verified in `audit/feats.jsonl`):**
     - *Hard Prereq Blocker (`1`):* `favored` (`Urban Savant`).
     - *Wonderworker OR-Branch Completeness (`2`):* `favored_of_the_companions`, `knight_of_stars` *(alongside existing `servant_of_the_heavens`)*.
     - *Class Auto-Grants (`5`):* `sharp_shooting` (`Order of the Bow Initiate` Lv6), `sudden_empower`, `sudden_enlarge`, `sudden_widen`, `sudden_maximize` (`Warmage` Lv7/10/15/20).
     - *`Legendary Dreadnought` Epic Bonus Pool (`11` missing of `14`):* `devastating_critical`, `dire_charge`, `epic_fortitude`, `epic_prowess`, `epic_toughness`, `epic_weapon_focus`, `epic_weapon_specialization`, `fast_healing`, `improved_combat_reflexes`, `overwhelming_critical`, `penetrate_damage_reduction`.
     - *`Warblade` Bonus List (`6` missing of `19`):* `blade_meditation`, `ironheart_aura`, `stone_power`, `tiger_blooded`, `unnerving_calm`, `white_raven_defense`.
     - *`Fortune's Friend` Luck Pool (`7` missing; `lucky_start` already exists):* `better_lucky_than_good`, `victors_luck`, `tempting_fate`, `unbelievable_luck`, `survivors_luck`, `good_karma`, `healers_luck` *(all tagging `feat_category:luck` so `Fortune's Friend` can filter/prereq declaratively via `has_tag: 'feat_category:luck'`, matching `lucky_start.json`)*.
2. **ToB Maneuvers (`15` on disk) & Soulmelds (`4` on disk):**
   - Maneuvers exist across `devoted_spirit` (`5`), `shadow_hand` (`3`), `stone_dragon` (`3`), `white_raven` (`3`), `desert_wind` (`1`); `0` on disk in `diamond_mind`, `iron_heart`, `setting_sun`, `tiger_claw` *(Warblade & Swordsage remain fully playable via `stone_dragon` / `white_raven` / `shadow_hand` / `desert_wind` without expanding `222C-3` into a full ToB maneuver intake)*.
   - Soulmelds: `blink_shirt`, `girallon_arms`, `incarnate_avatar`, `unicorn_horn` (`4` on disk).
3. **Dedicated Task `222C-3c` — Official Spell-List `levelByClass` Tagging (`spells/*.json`):**
   - Verified exact overlap (including SRD-rename & suffix normalization, e.g. `Bigby's Clenched Fist -> clenched_fist`, `Greater Arcane Sight -> arcane_sight_greater`, `Invisibility Greater -> greater_invisibility`) between `docs/dnd35e/corpus/compendium/spells/_class_lists/{beguiler,warmage,duskblade,jester}Spells.md` and `public/data/rulesets/dnd35e/spells/*.json`:
     - **`beguiler`**: **`52`** matched on disk / `111` in PHB II list *(covers all spell levels `0..9`)*
     - **`warmage`**: **`50`** matched on disk / `98` in CArc list *(covers all spell levels `0..9`)*
     - **`duskblade`**: **`37`** matched on disk / `71` in PHB II list *(covers all spell levels `0..5`)*
     - **`jesterbase`**: **`51`** matched on disk / `94` in DC list *(covers all spell levels `0..6`)*
   - `archivist`, `favoredsoul`, and `mystic` resolve via `spellListAliasIds: ["cleric"]`.

---

## 9. Console Generalization & Anti-Silo Trade-Off Check (`Wave 222C-3`)

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| Armored Mage ASF Exemptions (`Beguiler`, `Duskblade`, `Warmage`, `Urban Savant`, `Bard`) | Tier-2 `collectEquippedArcaneSpellFailure` + Layer-B `ruleOverrides` (`ignore_asf_categories` / item tag match) | All 5 classes ignore ASF selectively (`light`, `medium`, shields excluding tower); resolving from `ruleOverrides` + equipped item tags eliminates class-ID switches and works for ACFs/feats (`Battle Caster`). | Keep in Tier-2 `spell_cast_helpers.ts` + `DND35E_RULE_KEY`; Tier-1 Console has no ASF concept. | **Generalize in Tier-2 `spell_cast_helpers.ts` via `ruleOverrides`** |
| `'spontaneous_full_list'` & `spellListAliasIds` | Existing `spellAcquisitionMode` enum + `resolveSpellLevelForActorClass` / `getSpellLevelForClass` SPOCs | Adding `'spontaneous_full_list'` and checking `classDef.spellListAliasIds` in progression + builder lets full-list casters (`Beguiler`, `Warmage`, future `Dread Necromancer`) and Cleric-aliased casters (`Archivist`, `Favored Soul`, `Mystic`) populate spellbooks cleanly. | Do **not** auto-grant domain-only spells on `'spontaneous_full_list'` unless `addsDomainSpellsToKnown` is declared; Tier-1 untouched. | **Extend Tier-2 `spellAcquisitionMode` + alias SPOCs** |
| Sneak Attack Crit-Immune Bypass (`Divine Strike`) & `Ranged Precision` / `Close Combat Shot` | Existing `resolvePrecisionDamageOnHit` (`combat_acf_riders.ts`) + `dnd35e_ranged_adapter.ts` | Letting `resolvePrecisionDamageOnHit` read `critImmunityBypassTags` (`['type:undead']`) generalizes `Divine Strike` alongside `Penetrating Strike`. Extending `dnd35e_ranged_adapter.ts` for `Ranged Precision` (+1d8..+5d8 standard action), `Extended Precision` (60ft), & `Close Combat Shot` (no ranged AoO) covers Order of the Bow Initiate + future ranged prestige riders. | Keep ranged precision as clean parameters in Tier-2 ranged strike resolution rather than inventing a new Console action schema. | **Extend Tier-2 `combat_acf_riders.ts` + `dnd35e_ranged_adapter.ts`** |
| `Weapon Aptitude` Fighter Equivalency & Bonus-Feat Pool Prereqs/Filters | Tier-2 `builder_prereq_context.ts` + `DnD35ClassFeatureDetailSchema` | `effectiveClassLevelContribution` (`{ targetClassId: 'fighter', offset: -2, minClassLevel: 3 }`) lets `Warblade` qualify for Fighter feats cleanly. Adding `bonusFeatPoolIgnorePrerequisites?: boolean` + feat-tag/category filter fixes `builder_feats.ts` forcing `ignorePrerequisites: true` on non-Monk pools (`Warblade`, `Ronin`, `Fortune's Friend`, `Legendary Dreadnought`). | Keep prereq evaluation strictly Tier-2; preserve `ignorePrerequisites: true` default for legacy Monk/Ranger pools. | **Extend Tier-2 schemas + `builder_feats.ts` & `builder_prereq_context.ts`** |
| `Archivist` Dual-Slot Casting, `Favored Soul` Dual-DC, `Mystic` Domain-Known & `Warmage Edge` | `DnD35ClassDefinitionSchema` -> `DnD35ClassSpellbookState` + `spell_cast_effects.ts` | Optional **`bonusSlotsAbility`** (`Archivist` HoH RAW `Int` DCs / `Wis` slots), optional **`saveDcAbility`** (`Favored Soul` `Cha` slots / `Wis` DCs), optional **`addsDomainSpellsToKnown`** (`Mystic`), and `target: 'spell_damage'` modifier lookup in `spell_cast_effects.ts` (`case 'damage'`) solve 4 distinct class mechanics declaratively. | Keep single `castingKeyAbility` as default fallback when `bonusSlotsAbility` or `saveDcAbility` is omitted. | **Add optional Tier-2 spellbook fields + `spell_damage` modifier** |
| Epic BAB/Save (`HD >= 21`/`22`), `High Arcana` & `Wonderworker` Bonus Slots | `aggregateProgressionChassis` (`progression.ts`), `ledger_features_spells.ts`, `stackWithSameTypeGroup` | Wiring SRD `HD >= 21` Epic Attack (`+floor((HD-19)/2)`) and `HD >= 22` Epic Save (`+floor((HD-20)/2)`) makes `Legendary Dreadnought`'s `BAB +23` prereq reachable while preserving pre-epic `<=20` tracks. `Thick Skinned` reuses `stackWithSameTypeGroup`. `High Arcana` & `Wonderworker` slot choices extend `ledger_features_spells.ts` cleanly. | Strictly preserve `MAX_ITERATIVE_ATTACKS = 4` (`progression.ts:17`) and zero changes for `HD <= 20`. | **Extend `progression.ts` (`HD >= 21`) & `ledger_features_spells.ts`** |

---

## 10. Existing Primitives & Fragmentation Audit (SPOC) (`Wave 222C-3`)

1. **`spellListAliasIds` Fragmentation:**
   - `spellbook_loot.ts:88` reads `classDef.spellListAliasIds`, **but** `resolveSpellLevelForActorClass` (`progression/ledger_features_spells.ts`) and `getSpellLevelForClass` (`builder/builder_spell_eligibility.ts:30`) do **not**. Routing alias resolution through both canonical SPOCs enables `Archivist` / `Favored Soul` / `Mystic` -> `cleric` spellbooks cleanly.
2. **Armored Mage ASF Caller Bypass (`spell_cast_helpers.ts:814`):**
   - Both `spell_cast_resolver.ts:627` and `shadow_magic.ts:263` route through `collectEquippedArcaneSpellFailure`. Updating this single SPOC (checking caster `ruleOverrides` against equipped armor/shield tags) covers every arcane caster automatically.
3. **`bonusFeatPool` Prerequisite Hardcode (`builder_feats.ts:170–176, 364–370`):**
   - Both creation and level-up feat slot builders currently hardcode `poolType: 'monk_bonus'` and `ignorePrerequisites: true` on any non-empty `bonusFeatPool`. Adding `bonusFeatPoolIgnorePrerequisites` (default `true` for Monk/Ranger compat) + tag/category pool matching fixes `Warblade`, `Archivist`, `Ronin`, `Fortune's Friend`, and `Legendary Dreadnought` at both call sites.
4. **Missing `spell_damage` Resolution (`spell_cast_effects.ts:515–595`) & Ranged Precision (`dnd35e_ranged_adapter.ts:1–170`):**
   - `spell_cast_effects.ts` `case 'damage'` currently has `0` references to `spell_damage` modifiers (`Warmage Edge`).
   - `dnd35e_ranged_adapter.ts` already handles Point Blank Shot (`30ft`), cover, and threatened-square AoO checks—making it the clean SPOC to wire `Ranged Precision` (+1d8..+5d8 standard-action shot), `Extended Precision` (`60ft`), and `Close Combat Shot` (suppress ranged AoO).
5. **Already-Ready Subsystems (`tactical_deck.system.ts:37`, `initiator.ts:207`, `incarnum.ts:187`, `effect_system.types.ts:138`, `class_race_validator.ts:46–57`):**
   - `action_recovery` refresh policy is **already** implemented in `tactical_deck.system.ts` & `initiator.ts` (`Swordsage` / `Warblade`).
   - `meldshaperProfile` (`Crown..Soul`, `totem`) is **already** wired & validated for `1..maxLevel` (`Incarnate` / `Soulborn`).
   - `DnD35ModifierValueFormulaSchema` (`ability_modifier` + `capByActorMetric` + `selfTags*`) already handles `Battle Clarity`, `Swordsage AC Bonus`, and `Jester's Audacity` with zero schema additions.
   - `class_race_validator.ts:46–57` already allows `[0]` progression rows (`row.bab >= prev.bab`) for `Legendary Dreadnought`.
6. **ID Registry & Validator Parity (`system_content_{files,feat_ids_*,world_ids}.ts`):**
   - Adding `22` class IDs grows `CLASS_IDS` in `system_content_files.ts` to 58 entries (`<300` lines). Adding `47` race IDs grows `system_content_world_ids.ts` from 147 to ~194 lines (`<250` lines). Adding `31–33` feats shards cleanly into existing `system_content_feat_ids_*.ts` (`<300` lines).

---

## 11. Three-Tier & Declarative Purity Check ("New Content Mod" Litmus Test)

- **Tier 1 Console (`src/core/`, `src/systems/`, `src/types/`):** **Zero changes.**
- **Tier 2 Cartridge (`src/rulesets/dnd35e/`):** Generic schema/math extensions only (`progression.ts` `HD >= 21` Epic Attack/Save, `ruleOverrides` ASF exemption, `'spontaneous_full_list'`, `spellListAliasIds`, `bonusSlotsAbility`, `saveDcAbility`, `addsDomainSpellsToKnown`, `spell_damage`, `effectiveClassLevelContribution`, `bonusFeatPoolIgnorePrerequisites`, `critImmunityBypassTags`, `Ranged Precision`/`Close Combat Shot`, `Duskblade` `Spell Power` + channel action, `High Arcana`/`Wonderworker` slot ledger). **Zero** class-ID, race-ID, or feat-ID branches in `.ts`.
- **Tier 3 JSON (`public/data/rulesets/dnd35e/`):** `22` classes + `47` UA variant races + `31–33` supporting feats + `222C-3c` `spells/*.json` `levelByClass` tags.
- **Litmus Test Result:** Any future campaign class (e.g., *Dread Necromancer*, *Healer*, *Swashbuckler*) or UA environmental subrace drops in as pure JSON with zero `.ts` changes.

---

## 12. Cascading Effects Map (`Upstream / Downstream / Lateral`)

| Change | Upstream | Downstream | Lateral |
| :--- | :--- | :--- | :--- |
| New `22` `classes/*.json`, `47` `races/*.json`, `31–33` `feats/*.json` | `CLASS_IDS` (`system_content_files.ts`), `RACE_IDS` (`system_content_world_ids.ts`), `FEATURE/FEAT_IDS` (`system_content_feat_ids_*.ts`) | `run-validator.ts` (`100%` disk parity & FK checks), Character Builder class/race/feat pickers, `level_ledger.ts` | `222E` `audit/{classes,races,feats,rules}.jsonl` promotions; `audit/rules.jsonl:223` `"16"` -> `"10"` evidence update; `docs/MILESTONES.md` |
| Epic `HD >= 21` Attack/Save (`progression.ts`) | Pre-epic 1–20 class chassis tracks | `aggregateProgressionChassis`, `builder_prereq_context.ts` (`BAB +23` check), sheet attack/save breakdown (`MAX_ITERATIVE_ATTACKS = 4` preserved) | Pre-epic `<=20` regression suites & NPC/monster HD >= 21 advancement |
| `bonusFeatPoolIgnorePrerequisites`, feat-tag pools (`feat_category:luck`), `effectiveClassLevelContribution` | `DnD35ClassFeatureDetailSchema`, `classes/*.json` | `builder_feats.ts`, `builder_levelup_validation.ts`, `builder_prereq_context.ts`, Character Creator UI | Legacy Monk/Ranger bonus feats (`ignorePrerequisites: true` default preserved) |
| `'spontaneous_full_list'`, `spellListAliasIds`, `bonusSlotsAbility`, `saveDcAbility`, `addsDomainSpellsToKnown`, `222C-3c` `levelByClass` tags | `DnD35ClassDefinitionSchema`, `spells/*.json` (`beguiler`/`warmage`/`duskblade`/`jesterbase`) | `builder_spell_eligibility.ts`, `builder_spells.ts`, `ledger_features_spells.ts`, `spell_cast_resolver.ts`, `spell_cast_effects.ts` (`Warmage Edge`) | `builder_prereq_helpers.ts` (`Archmage` 7th-lvl / 5-school check) & Quickcast UI |
| Armored Mage ASF + `Divine Strike` bypass + `Ranged Precision` / `Close Combat Shot` | `DND35E_RULE_KEY`, `classes/*.json` | `spell_cast_helpers.ts`, `combat_acf_riders.ts`, `strike_on_hit_damage.ts`, `dnd35e_ranged_adapter.ts` | Existing Bard light-armor ASF parity if desired |

---

## 13. Task-Specific Research Considerations *(Self-Extending — Resolved Scope & Invariants)*

1. **Epic BAB/Save Is Mandatory (`Legendary Dreadnought`):** Pre-epic 1–20 tracks cap at `+20` BAB while `Legendary Dreadnought` requires `BAB +23`. Wave `222C-3a` MUST implement SRD `HD >= 21` Epic Attack (`+floor((HD-19)/2)`) and `HD >= 22` Epic Save (`+floor((HD-20)/2)`) in `aggregateProgressionChassis`, preserving `MAX_ITERATIVE_ATTACKS = 4`.
2. **Supporting Feats & `222C-3c` Spell-List Tagging Included in Scope:** Wave `222C-3b` authors all `31` missing prerequisite/auto-grant/bonus-pool/Epic/ToB/Luck feats plus `2` Wonderworker OR-branch feats (`favored_of_the_companions`, `knight_of_stars`), and dedicated task `222C-3c` tags existing `spells/*.json` entries for `beguiler` (`50`), `warmage` (`50`), `duskblade` (`35`), and `jesterbase` (`49`).
3. **UA Aquatic Elf ID (`ua_aquatic_elf`) & RAW Fixes Locked:** `ua_aquatic_elf` (no gills, no Aquatic subtype) is confirmed as the variant race ID; `Archivist` follows HoH RAW (`Int` DCs & max spell level via `castingKeyAbility`, `Wis` bonus slots/day via `bonusSlotsAbility`); `Skullclan Hunter` and `Wonderworker` use doc RAW **d6** Hit Dice.
4. **Duskblade Arcane Channeling & Spell Power:** Standard-action vs. full-attack (Lv13) channeling needs clean live touch-spell strike wiring and Spell Power (`+2..+5` vs. SR) resolves cleanly via `caster_level` / SR-check modifiers alongside `Cloaked Casting`.
5. **High Arcana & Wonderworker Slot Interactions:** `High Arcana` permanently sacrifices a 5th–9th spell slot for chosen perks; `Wonderworker` allocates `+1/+2/+1` (Arcane) or `+2/+3/+2` (Divine) bonus slots per day across existing castable levels (max `+1` to highest level) without `+1 CL`. Both require explicit ledger/progression invariants in `ledger_features_spells.ts`.
6. **Pre-Epic Monotonicity & Non-Breakage Invariant:** Epic `HD >= 21` scaling, `bonusFeatPoolIgnorePrerequisites`, and `spellListAliasIds` must keep all existing 1–20 class/feat/Monk/Ranger tests 100% invariant.
7. **Open Timing Question — `audit/rules.jsonl:223` (`"16"` -> `"10"`):** `audit/rules.jsonl:223` (`rules:unearthedelementalvariants`) is the sole file claiming `"16"` elemental races instead of `10`. Confirm whether to patch that evidence string now in `222C-3` or alongside full promotions in `222E` (`validate-audit-catalogue` does not reject evidence text updates).

## 13.1 Pass 2 Deep-Audit Findings (Critical Catches Before Phase 2)

A full second pass across `prerequisite_types.ts`, `prerequisites.ts`, `prerequisite_schema.types.ts`, `builder_prereq_helpers.ts`, `spellbook_slots.ts`, `ledger_features_spells.ts`, `channel_spell.ts`, `builder_feats.ts`, and all 47 UA variant race / 33+ feat / 4 class spell-list corpus files surfaced **8 concrete catches** that prevent rework in Phase 2/3:

1. **Canonical SPOC Already Exists for Duskblade `Arcane Channeling` (`src/rulesets/dnd35e/magic/channel_spell.ts`, 826 lines):**
   - `channel_spell.ts` (`channelSpellProfile` on `DnD35ClassFeatureDetailSchema`) ALREADY implements weapon-stored spell channeling (`Ordained Champion`), explicitly designed for Duskblade! Wave `222C-3a` will **extend** `channel_spell.ts` for Lv13 full-attack multi-target discharge instead of inventing a parallel pipeline.
2. **Exact `PrerequisiteNode` AST Extensions Required for the `11` Prestige Classes & Supporting Feats:**
   - **Generalize `min_feat_count`** (backward-compatible with `pool: 'metamagic_or_item_creation'`): add optional `featCategory`, `featTag`, and `distinctTargetsForFeatId` so 1 SPOC solves:
     - `Archmage` (`Spell Focus` in 2 distinct schools -> `distinctTargetsForFeatId: 'spell_focus', minCount: 2`),
     - `Wonderworker` (2 Exalted feats -> `featCategory: 'exalted', minCount: 2` + `or([servant_of_the_heavens, knight_of_stars, favored_of_the_companions])`),
     - `better_lucky_than_good` (`featTag: 'feat_category:luck', minCount: 2`),
     - `sudden_empower` / `sudden_maximize` (`featCategory: 'metamagic', minCount: 1`).
   - **Extend `min_spell_level`** with optional `minDistinctSchools?: number` so `Archmage` (`5th+` spells in `>= 5` distinct schools) evaluates cleanly against `context.maxSpellLevelBySchool`.
   - **Add `min_scaling_pool`** (`{ type: 'min_scaling_pool', poolId: string, minValue: number }` reading `dndData.scalingPools`) so `Skullclan Hunter` (`Sneak Attack +2d6` -> `poolId: 'sneak_attack_dice', minValue: 2`) works without class-ID branching (`Turn Undead` already uses `has_tag: 'special_attack:turn_undead'`).
   - **Already Supported Out of the Box:** `Fortune's Friend` "any skill 8 ranks" (`min_skill_count_at_ranks` with `skillPrefix: ""`), `Jobber` "Literate" (`has_tag: 'trait:literate'`), `Order of the Bow Initiate` bows (`has_feat` `targetIdsAny: ['longbow','shortbow','composite_longbow','composite_shortbow']` — all 4 items exist), and `Incarnate`/`Soulborn` alignment subsets (`allowedAlignments`).
3. **Hidden Bugs Caught in `builder_prereq_helpers.ts` & `ledger_features_spells.ts`:**
   - **`builder_prereq_helpers.ts:127`:** `classDef.progression.find((r) => r.level === effectiveLevel)` returns `undefined` for Epic casters (`effectiveLevel > classDef.maxLevel`), dropping `maxArcaneSpellLevel` to `0`! Must clamp to `Math.min(classDef.maxLevel, effectiveLevel)`.
   - **`builder_prereq_helpers.ts:156–158`:** Hardcodes `'prayerbook_full_list'` and ignores `spellListAliasIds`, which would break PrC eligibility (`Archmage`, `Wonderworker`, `Mystic Theurge`) for `Beguiler`, `Warmage`, `Archivist`, `Favored Soul`, and `Mystic`.
   - **`ledger_features_spells.ts:238–296`:** `'spontaneous_full_list'` MUST still merge `rec.learnedSpellsByClass` / `rec.learnedSpells` so `Beguiler` & `Warmage` **Advanced Learning** spells aren't dropped; and `Mystic`'s `addsDomainSpellsToKnown` MUST populate domain spells inside the `spontaneous_known` branch (currently only inside `prayerbook_full_list`).
4. **All `saveDcAbility` & `bonusSlotsAbility` Call Sites Mapped (`5` files):**
   - `spellbook_slots.ts:87–126` (`computeClassLevelSlotSummaries`) is the central SPOC for `bonusSlots` (`Archivist` `bonusSlotsAbility: 'wis'`), `saveDc` (`Favored Soul` `saveDcAbility: 'wis'`), `Wonderworker` `bonusSlotsByLevel`, and `Archmage` `High Arcana` `sacrificedSlotsByLevel`.
   - Remaining live save-DC sites: `spell_cast_resolver.ts:613, 837, 1369`, `dnd35e_quickcast_model.ts:467–469`, `dnd35e_lifecycle_adapter.ts:192`, `channel_spell.ts:324, 465, 683`.
5. **CRITICAL `Soulborn` Incarnum Feat Gap & `Warblade` ToB Discipline Gap:**
   - **Soulborn (`Lv3/7/11` Bonus Incarnum Feat):** Only `4` Incarnum feats exist on disk (`psycarnum_blade`, `psycarnum_infusion` [both require `trait:naturally_psionic`], `sapphire_fist` [requires `stunning_fist`], `rapid_meldshaping` [Con 13]). A non-psionic Soulborn has **only 1** legal Incarnum feat for **3** bonus slots! **Recommendation:** Include `5` core MoI Incarnum feats (`azure_toughness`, `bonus_essentia`, `cobalt_power`, `midnight_dodge`, `cobalt_charge` — all `composition-required` with existing prereqs) in `222C-3b`.
   - **Warblade (`ironheart_aura` & `unnerving_calm`):** Require an `iron_heart` stance and a `diamond_mind` strike, while `iron_heart`, `diamond_mind`, `setting_sun`, and `tiger_claw` currently have `0` maneuvers on disk. **Recommendation:** Include `4` starter Lv1 ToB maneuvers/stances (`punishing_stance` [Iron Heart stance], `sapphire_nightmare_blade` [Diamond Mind strike], `mighty_throw` [Setting Sun strike], `wolf_fang_strike` [Tiger Claw strike]) so all 9 ToB disciplines and every Warblade bonus feat are 100% live-testable.
   - **Existing Luck Feats:** `3` Luck feats ALREADY exist (`lucky_start`, `protected_destiny`, `psychic_luck` — all carrying `grantedTags: ['feat_category:luck']`), combining with our `7` new Luck feats for `10` total (`allowedFeatTags: ['feat_category:luck']` on `FeatSlotDescriptor`, alongside existing `allowedFeatCategories` for `Wonderworker`/`Soulborn`).
   - **Zero Chained Feat Gaps:** All prerequisites of all `33+5` supporting feats (`Cleave`, `Great Cleave`, `Power Attack`, `Improved Critical`, `Weapon Focus`, `Weapon Specialization`, `Improved Initiative`, `Combat Reflexes`, `Point Blank Shot`, `Precise Shot`, `Endurance`, `Run`) already exist on disk!
6. **Item ID, UA Race Collision & Bonus-Feat Audit:**
   - **Item ID fix:** Disk ID is **`short_sword`** (not `shortsword`) for `Beguiler` & `Jester`.
   - **UA Race IDs (`47`):** `0` collisions with existing `RACE_IDS` (`ua_aquatic_elf` safely avoids future MM Aquatic Elf); all `11` base race JSONs exist; racial bonus feats verified (`Desert Orc` -> `endurance`, `Desert Half-Orc` -> `run`, both on disk); `Cold Endurance` & `Heat Endurance` are `+4` racial Fort traits (not feats).
7. **Weapon Bypass (`Skullclan Hunter`) & Armored Speed (`Mamluk`):**
   - `combat_exchange_roll_phase.ts:119` already checks `bypassTags.includes('ghost_touch')` and `attack_routine.ts` merges `bypassTags`: declarative `grantedWeaponBypassTags` (with optional target-tag filter) cleanly powers `Sword of Light` (overcome undead DR) & `Sword of Darkness` (`ghost_touch`).
   - `RuleOverride` for medium/heavy armor speed suppression cleanly powers `Mamluk`'s `Hardened` (Lv1) & `War-Hardened` (Lv7), alongside existing `toughness.json` `"repeatable": { "mode": "stacking" }` for Mamluk Lv5.
8. **Exact Updated `222C-3c` Spell-List Matches (`190` Total Tag Additions Across `4` Classes):**
   - `beguiler`: **`52`** (was 50), `warmage`: **`50`**, `duskblade`: **`37`** (was 35 — caught `Bigby's Clenched Fist -> clenched_fist`), `jesterbase`: **`51`** (was 49).

---

## 14. Handoff Status (Phase 1 Gate — Pass 2 Complete)

- **Ready for Phase 1 Confirmation:** Two full research passes are complete with zero unverified assumptions. Please confirm:
  1. Patch `"16"` → `"10"` in `docs/dnd35e/corpus/catalogue/audit/rules.jsonl:223` now in `222C-3` vs. `222E`?
  2. Include the **`5` core MoI Incarnum feats** (unblocking `Soulborn` Lv3/7/11) and **`4` Lv1 starter ToB maneuvers/stances** (covering the 4 empty disciplines + unblocking `ironheart_aura` & `unnerving_calm`) in `222C-3b`?
  3. Confirm `./docs/research_notes.md` so we can enter **Phase 2 (`./docs/implementation_plan.md`)**.

