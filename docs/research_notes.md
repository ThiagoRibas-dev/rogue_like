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
