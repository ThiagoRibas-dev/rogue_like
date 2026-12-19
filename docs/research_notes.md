# Wave 222D — Research Notes (Phase 1: Pass 2 — Updated Post-Architecture Discussion)

**Milestone / Task:** Wave 222D (Task 222.4 — `docs/MILESTONES.md:2949–2953`)  
**Title:** SRD Bestiary, Domestic Livestock, Mounts, Swarm & `compendium/monsters/` Backfill  
**Deferred Follow-Up Logged:** Task 222.6 (`docs/MILESTONES.md`) — *Emergent Reproduction Overrides, Dynamic Hybrid Synthesis, Pasture AI & Genealogy Graph*  
**Status:** Phase 1 Research Pass 2 — Incorporating User Architectural Review, Awaiting Final Gate-1 Confirmation (`AGENTS.md` §1)

---

## 1. Executive Summary & Baseline Inventory

A full read-only audit of `public/data/rulesets/dnd35e/`, `src/rulesets/dnd35e/`, `src/systems/labor/`, `src/systems/lifecycle/`, `src/ai/`, `scripts/audit-dnd35e-corpus/`, `public/data/campaigns/default/`, and `docs/dnd35e/corpus/compendium/monsters/` established the exact starting baseline and separated **Wave 222D scope** from the deferred **Task 222.6** simulation primitives:

| Surface | Current State | Key Gap for Wave 222D |
| --- | --- | --- |
| `public/data/rulesets/dnd35e/races/` | **138** JSON files (`64` playable, `74` monstrous) | **37** of the milestone's named creatures already exist; **32** unambiguous creatures are missing across Buckets 1–3 (`33–38` depending on `bison`, `falcon`, and mid-CR planar outsiders). **19** existing non-vocal/mindless races erroneously hardcode `"automaticLanguages": ["common"]`; **`wolf.json`**, **`riding_dog.json`**, and ~10 other animals/vermin/oozes have SRD speed, ability, sense, or CR drifts. |
| `public/data/rulesets/dnd35e/subtypes/` | **20** JSON files (`SUBTYPE_IDS` in `system_content_files.ts`) | **`swarm.json` is missing** (even though `combat_exchange_roll_phase.ts:127` and `ride_mount_tactics.ts:69` already check `subtype:swarm`). |
| `DnD35IncomingDamageMultiplierSchema` & `mitigateIncomingDamage` | Supports `effectTagsAny` + `multiplier` only (`effect_system.types.ts:214`, `damage_vitality.ts:147`) | Cannot express Tiny Swarm's *"half damage from slashing and piercing weapons (not AoE/splash)"* without optional `effectTagsAll` and `effectTagsNone`. Also `dnd35e_ranged_adapter.ts:387` hardcodes `'piercing'` instead of the weapon's actual `damageType`. |
| `pasture.system.ts` & `default/entities.json` livestock | `resolveActorHusbandryProfile` (`:78`) only reads `campaign.entities[tpl.templateId]?.husbandryProfile`; `yields` checks only `requiresFed` (`:338`); `dairy_cow`/`wool_sheep`/`barn_chicken` lack `raceId` & `lifeCycle` | **Three Anti-Silo Fixes Needed Now:** (1) Add Tier-1 `RulesetContract.resolveActorHusbandryProfile?` fallback so race-hydrated livestock work in pastures; (2) Add Layer-A tag predicates (`requiredSelfTagsAll?`, `requiredSelfTagsNone?`) to `HusbandryYield` & `HusbandryVerbDefinition` evaluated against live projected tags (`gender:*`, `stage:*`, `species:*`) so calves/bulls aren't milked and future hybrids emergently inherit verbs; (3) Bind `default` campaign `dairy_cow`/`wool_sheep`/`barn_chicken` to canonical `raceId`, `lifeCycle`, and `species:*` tags. |
| `stage_tables.json` & `species_compatibility.json` | Has `wolf`, `riding_dog`, `horse`, `poultry`, `bovine`, `dragon_external`, `ageless`; compat pairs `wolf_litter`, `chicken_clutch`, `bovine_calf` | Missing **`ovine`**, **`caprine`**, and **`porcine`** lifecycle stage tables and compatibility rules (`ovine_lamb`, `caprine_kid`, `porcine_litter`, plus `horse_foal`). |
| `docs/dnd35e/corpus/compendium/monsters/` & `source_inventory.ts` | **975** rows in `monsters.jsonl` — **100% (`975/975`)** currently forced to `sourceQuality: 'stub'`, `readiness: 'source-blocked'` | `source_inventory.ts:330–335` & `442–448` unconditionally return `'stub'`. Legacy stubs also suffer from misfiled CR folders (`cr_16/Donkey.md`, `cr_25/Pony.md`, `cr_25/Owl.md`), duplicate pairs (`Rat Swarm.md` + `SWARM RAT.md`), and ~12 missing SRD animal `.md` files. |

---

## 2. Livestock, Breeding & Emergent Story Architecture Audit (Summary of Discussion)

Testing the current engine against three concrete emergent scenarios — **(1) a regular cow's biological & behavioral life**, **(2) a mad-mage ritual declaring `male human + female bovine → minotaur` or `male pig + female bovine → cow-pig`**, and **(3) a *Familicide* artifact killing every living blood relative of a target** — surfaced exact architectural boundaries:

### 2.1 What Already Uses General Primitives
- **Universal Actor Symmetry (`Rule #18`):** Livestock are standard ECS Actors (`Tags`, `LifeCycle`, `Husbandry`, `Memory`, `Preferences`, `ControllerLink`, `RulesetData`).
- **Tag-Driven Pastures, Feed & Custom Verbs:** `PastureZone.speciesTags`, `feedTags`, and `campaign.husbandryVerbs` already operate via semantic tags.
- **Unified Reproduction Pipeline (`reproduction.system.ts` + `gestation_egg.system.ts`):** Livestock share the same reproduction engine as humanoids (`genderMatrix`, `canReproduce`, additive `fertility`/`virility` `StatModifier`s, live birth vs. egg laying + incubation, blended psychology/preferences, `parent`/`child` bonds, household `livestockEntityIds` enrollment, and Cartridge `onOffspringSynthesized`).

### 2.2 Agreed Scope Split — Wave 222D vs. Deferred Task 222.6

To keep Wave 222D laser-focused while preventing new silos from being baked into 14+ livestock races:

- **In Scope for Wave 222D (Foundational Anti-Silo Wiring):**
  1. Tier-1 `RulesetContract.resolveActorHusbandryProfile?` fallback + composable tag-matched `husbandryVerbs` resolution in `pasture.system.ts`.
  2. Layer-A tag predicates (`requiredSelfTagsAll?`, `requiredSelfTagsNone?`) on `HusbandryYield` & `HusbandryVerbDefinition`, evaluated against live projected tags (`TagsComponent` + `age_stage` `stage:*`/`gender:*` + `ruleset.resolveActorEffectiveTags`).
  3. Canonical `species:*` tag alignment (`species:bovine`, `species:ovine`, `species:caprine`, `species:porcine`, `species:poultry`, `species:equine`) across new `races/*.json`, `stage_tables.json`, `species_compatibility.json`, and `default/entities.json` (`dairy_cow`, `wool_sheep`, `barn_chicken` bound to real `raceId` + `lifeCycle`).
  4. All Wave 222D Bestiary, Swarm (`subtypes/swarm.json` + multi-tag damage multipliers + Swarm combat primitives), Drifted-Race repairs (19 races), and `compendium/monsters/` backfill + `source_inventory.ts` upgrade.
- **Deferred to Task 222.6 (`docs/MILESTONES.md`, scheduled right after Wave 222E / before M223):**
  1. **Layer-3 Runtime Compatibility Map Overrides:** Extending `collectAllSpeciesCompatibilityRules` (`reproduction.system.ts:178`) with scoped, `sourcePath`-revocable runtime `SpeciesCompatibilityRule` providers (world/area rituals, artifacts, or status effects with optional `expiresAtTurn` and `bypassOntologyGate?: boolean`) so magical effects declaratively add/override pairings (e.g., *man + cow → minotaur*, *male pig + female bovine → cow-pig*, or bloodline curses) using the exact existing `SpeciesCompatibilityRule` schema.
  2. **Dynamic Parent-Blending Offspring Synthesis & Race-Based Delivery:** Lifting `gestation_egg.system.ts:447`'s hard requirement on pre-authored `campaign.entities[templateId]` and adding a declarative `synthesisMode: 'blend_parents'` synthesis path (`PropertyOverlay` + unioned `species:*` tags + blended abilities/natural weapons/yields).
  3. **Pasture-Zone AI & Autonomous Livestock Breeding:** Making `wander.behavior.ts` / `routine.behavior.ts` respect `ControllerLink.assignedZoneId` (`PastureZone`) and wiring compatible-pair `resolveReproductionAttempt` triggers into pasture daily catch-up and/or a rancher `"breed"` command.
  4. **Immutable Genealogy / Heritage Graph (`GameState.genealogy` + `genealogy.system.ts`):** Compact JSON-serializable biological parentage ledger (`{ entityId, parentIds, birthTurn, speciesKey, raceId?, bloodlineTags }`) surviving death/despawn/severed social bonds, plus pure BFS bloodline queries (`getAncestors`, `getDescendants`, `getBloodRelatives`) for *Familicide*, bloodline curses, dynastic claims, and livestock pedigrees.

---

## 3. Phase 1 Checklist

### 3.1 Console Generalization & Anti-Silo Trade-Off Check

| Feature / Silo | Candidate Console / Cartridge Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| **Race-hydrated Livestock Husbandry Profile Lookup** (`pasture.system.ts:78` ignores `race.defaultHusbandryProfile`) | **Tier-1 Console:** Optional `RulesetContract.resolveActorHusbandryProfile?(state, entityId): HusbandryProfile \| undefined` fallback inside `pasture.system.ts#resolveActorHusbandryProfile`. | Zero save bloat (avoids copying static `HusbandryProfile` onto every `HusbandryComponent`). Keeps Tier-1 `pasture.system.ts` ruleset-agnostic while unlocking all 6 pasture/apply call sites for race-hydrated livestock and future cartridges. | Campaign template `husbandryProfile` still takes precedence for campaign overrides. Do not store static yield arrays inside `HusbandryComponent`. | **GENERALIZE (Wave 222D — Tier-1 `RulesetContract`)** |
| **Biologically Conditioned Husbandry Yields & Verbs** (calves/bulls currently milkable; hybrids need tag-composable verbs) | **Tier-1 Console:** Add optional Layer-A predicates `requiredSelfTagsAll?: string[]` and `requiredSelfTagsNone?: string[]` to `HusbandryYieldSchema` & `HusbandryVerbDefinitionSchema`, evaluated against live projected tags (`Tags` + `age_stage` `stage:*`/`gender:*` + Cartridge `resolveActorEffectiveTags`). | Uses the exact same Layer-A tag predicate algebra as `StatModifier`/`RuleOverride` (`AGENTS.md` Rule #19). Naturally gates milking to `['gender:female', 'stage:adult']`, egg-laying to `['gender:female', 'stage:adult']`, shearing to `['stage:adult']`, and lets future hybrids/spells emergently inherit verbs via tags. | Keep strictly to tag predicates (zero hardcoded gender/stage strings in `pasture.system.ts`). Legacy yields omitting predicates remain 100% backward compatible (preserving existing tests). | **GENERALIZE (Wave 222D — Tier-1 Tag Predicates)** |
| **Swarm & Multi-Tag Incoming Damage Mitigation** (`Tiny` 0.5x piercing/slashing weapons vs `Diminutive/Fine` 0x weapons vs `1.5x` AoE/splash) | **Tier-2 Cartridge:** Extend `DnD35IncomingDamageMultiplierSchema` (`effect_system.types.ts:214`) & `mitigateIncomingDamage` (`damage_vitality.ts:147`) with optional `effectTagsAll?: string[]` and `effectTagsNone?: string[]`; fix `dnd35e_ranged_adapter.ts:387` to pass weapon `damageType` instead of hardcoding `'piercing'`. | Expresses Tiny Swarms, Diminutive/Fine Swarms, plants/oozes/objects, and campaign mods purely in JSON with zero `.ts` branches. Fixing ranged damage types ensures Slings (`bludgeoning`) deal full 1.0x damage to Tiny Swarms while Arrows (`piercing`) deal 0.5x. | Keep in Tier-2 D&D 3.5e Cartridge (`damage_vitality.ts`). Optional fields guarantee full backward compatibility. | **EXTEND EXISTING TIER-2 PRIMITIVE (Wave 222D)** |
| **Natural Attack Types (`hoof`, `swarm`), Swarm Distraction & Single-Target Spell Immunity** | **Tier-2 Cartridge:** Extend `NaturalWeaponDescriptorSchema.naturalType` (`'hoof'`, `'swarm'`) + optional `autoHit?: boolean`; add optional `appliedConditionId?: DnD35ConditionId` + `durationRounds?: number` to `OnHitRiderDescriptorSchema`; add `DND35E_RULE_KEY.ImmuneToSingleTargetSpells` on `subtypes/swarm.json`. | Horses/ponies/mules/camels attack with `hoof`; swarms attack with `swarm` (`autoHit: true`). `appliedConditionId: 'nauseated'` unlocks Rat Swarm Distraction (Ex) and Troglodyte Stench declaratively; `ImmuneToSingleTargetSpells` enforces SRD Swarm spell immunity via `RuleOverride` (`Rule #17`). | Do not build a multi-tile swarm-space-overlap movement engine in Wave 222D; keep combat resolution flat and serializable. | **EXTEND EXISTING TIER-2 PRIMITIVES (Wave 222D)** |
| **Runtime Compatibility Map Overrides, Dynamic `blend_parents` Hybridization, Pasture AI & Genealogy Graph** | **Tier-1 Console:** Layer-3 runtime `SpeciesCompatibilityRule` providers + `synthesisMode: 'blend_parents'` + `assignedZoneId` AI + `GameState.genealogy` graph. | Unlocks *man + cow → minotaur*, *cow-pig* dynamic hybridization, autonomous cattle herding/breeding, and *Familicide* bloodline traversal as pure Console primitives. | Too large to bundle inside a Bestiary + Corpus backfill wave without risking scope bloat and regression sprawl. | **DEFER TO TASK 222.6 (Logged in `docs/MILESTONES.md`)** |
| **Monster Corpus Quality & Statblock Extractor** (`scripts/audit-dnd35e-corpus/source_inventory.ts`) | **Audit Tooling:** Upgrade `classifyBaseDocumentQuality('monsters', doc)` and `extractMonsterEntries` to evaluate real SRD statblock Markdown structure; add inverted monster title aliases in `registry_index.ts`. | Replaces hardcoded `'stub'` classification for all 975 rows with truthful `complete`/`partial`/`stub` scoring, unblocking Wave 222E parity review. | Preserve legacy `sourcePath` paths on existing stubs (in-place backfill) so `monsters.jsonl` `entryId` lineage stays intact for Wave 222E. | **EXTEND EXISTING AUDIT TOOLING (Wave 222D)** |
| **Base Agricultural Yield Items (`fresh_milk`, `raw_wool`, `barn_egg`, `fertilized_egg`)** | **Tier-3 System Content vs Campaign-Only:** Currently duplicated in `default` and `shroudgarde`, absent from `public/data/rulesets/dnd35e/items/`. | Promoting them to Tier-3 `public/data/rulesets/dnd35e/items/` lets any D&D 3.5e campaign spawn race-backed livestock and harvest yields without missing-item failures. | Verify campaign override precedence in `loader.ts` & `run-validator.ts` in Phase 2 so `default`/`shroudgarde` definitions merge cleanly. | **RECOMMEND PROMOTE TO TIER-3 (Confirm in §6)** |

---

### 3.2 Existing Primitives & Fragmentation Audit (SPOC)

1. **`resolveActorHusbandryProfile` (`src/systems/labor/pasture.system.ts:78`) — FRAGMENTED (Fix Step 1):**
   - **6 call sites:** `assignLivestockToPasture` (`:141`), `getValidHusbandryVerbsForEntity` (`:319`), `executeHusbandryVerb` (`:368`), `applyPastureHusbandryCatchUp` (`:531`, `:575`), `apply.system.ts` (`:245`).
   - **Consolidation:** Route fallback through `ruleset.resolveActorHusbandryProfile?.(state, entityId)` inside `resolveActorHusbandryProfile` AND add a shared helper `collectActorHusbandryTags(state, entityId)` (merging `TagsComponent`, `HusbandryComponent.speciesTag`, `age_stage` projected `stage:*`/`gender:*`, and `ruleset.resolveActorEffectiveTags`) so both `getValidHusbandryVerbsForEntity` and `executeHusbandryVerb` evaluate `requiredSelfTagsAll`/`requiredSelfTagsNone` identically.
2. **`mitigateIncomingDamage` (`src/rulesets/dnd35e/combat/damage_vitality.ts:93`) — CANONICAL SPOC (Extend Step 1):**
   - Called from `dnd35e_damage_processor.ts:144` and `retaliation_resolver.ts:116`.
   - **Ranged damage tag bug:** `dnd35e_ranged_adapter.ts:387` hardcodes `'piercing'`; route actual weapon `damageType` into queued damage tags. Also verify `breath_weapon_resolver.ts` and `psionics_resolver.ts` emit `DND35E_DELIVERY_TAG.Area` on AoE effects so Swarm `1.5x` AoE damage applies uniformly.
3. **`collectRaceIncomingDamageMultipliers` (`src/rulesets/dnd35e/races.ts:47`) — CANONICAL SPOC (Reuse):**
   - Already merges race + subtype multipliers across `races.ts:437` and `archetype_resolver.ts:204`.
4. **`resolveRaceAutomaticLanguages` (`src/rulesets/dnd35e/races.ts:33`) — CANONICAL SPOC (Data Repair):**
   - Already enforces the non-vocal/mindless guard across `races.ts`, `archetype_resolver.ts`, and `DnD35eInspector.tsx`; bypassed only because 19 legacy `races/*.json` files explicitly hardcode `"automaticLanguages": ["common"]`.
5. **`advanceMonsterByHitDice` (`src/rulesets/dnd35e/creature_advancement.ts`) — CANONICAL SPOC (Reuse):**
   - New races author explicit `advancementByHitDice` tables consumed directly by `archetype_resolver.ts:110`.
6. **`extractMonsterEntries` + `classifyBaseDocumentQuality` (`scripts/audit-dnd35e-corpus/source_inventory.ts:330, 442`) — CANONICAL SPOC (Upgrade):**
   - Paired with `registry_index.ts` aliases for inverted compendium names (`SWARM RAT`, `EAGLE GIANT`, `GOLEM IRON/STONE/FLESH/CLAY`, `DEMON BALOR/MARILITH`, `DEVIL PIT FIEND`, `DWARF DUERGAR`, `ELF DROW`, `GIANT HILL`).

---

### 3.3 Three-Tier & Declarative Purity Check

| Layer | Wave 222D Artifacts | "New Content Mod" Litmus Test |
| --- | --- | --- |
| **Tier 1 — Core Console** | `RulesetContract.resolveActorHusbandryProfile?` (`src/types/ruleset.types.ts`); `requiredSelfTagsAll?` / `requiredSelfTagsNone?` on `HusbandryYieldSchema` & `HusbandryVerbDefinitionSchema`; shared `collectActorHusbandryTags` + fallback in `pasture.system.ts`. | Author adds a new milking/shearing/egg-laying creature or custom husbandry verb in JSON with tag conditions — **zero `.ts` edits**. |
| **Tier 2 — Ruleset Cartridge** | `DnD35IncomingDamageMultiplierSchema` (`effectTagsAll?`, `effectTagsNone?`), `mitigateIncomingDamage`, `NaturalWeaponDescriptorSchema` (`'hoof'`, `'swarm'`, `autoHit?`), `OnHitRiderDescriptorSchema` (`appliedConditionId?`, `durationRounds?`), `DND35E_RULE_KEY.ImmuneToSingleTargetSpells`, `dnd35e_ranged_adapter.ts` damage-type fix, `dnd35e` `resolveActorHusbandryProfile`, `SUBTYPE_IDS` (`'swarm'`), `RACE_IDS` registration. | Author adds a Diminutive Spider Swarm, Fine Locust Swarm, or Stench monster in JSON — **zero `.ts` edits**. |
| **Tier 3 — System Content (JSON)** | `subtypes/swarm.json`, `stage_tables.json` (`ovine`, `caprine`, `porcine`), `species_compatibility.json` (`ovine_lamb`, `caprine_kid`, `porcine_litter`, `horse_foal`), `~33–38` new `races/*.json`, `~19–22` repaired `races/*.json`, (optional 4 agricultural trade-good `items/*.json`), and `default/entities.json` livestock `raceId`/`lifeCycle` alignment. | Pure Zod-validated JSON; zero content-ID branches in `.ts`. |

---

### 3.4 Cascading Effects Matrix (`Upstream / Downstream / Lateral`)

| Planned Change | Upstream (Callers, Loaders, Fixtures, Tests) | Downstream (Renderers, Validators, Serializers, Saves, Audits) | Lateral (Sibling JSONs, Campaigns, Docs, SSOT) |
| --- | --- | --- | --- |
| **Add `subtypes/swarm.json` + `'swarm'` in `SUBTYPE_IDS`** | `system_content_files.ts`, `loader.ts`, `tests/helpers.ts`, `run-validator.ts`. | **`tests/dnd35e/bestiary_benchmarks/bestiary_races_templates.test.ts:232`** asserts `expect(Object.keys(subtypesRaw).length).toBe(20)` → update to `21` + assert `swarm` subtype. | `docs/SSOT_DND35E.md` if new `.ts` files added. |
| **Repair `wolf.json`, `riding_dog.json`, and 17 other drifted races** | `applyRaceToActorChassis`, `hydrateArchetypeData`, `advanceMonsterByHitDice`. | Verify `bestiary_races_templates.test.ts:298` (`advanceMonsterByHitDice(wolf, 4)`) and `protocol_keys_and_hygiene.test.ts:428` stay green. Check any Riding Dog tests for even `{4,4,4,-8,2,-4}` ability adjustments. | `DnD35eInspector.tsx` accurately shows no languages for mindless/non-vocal creatures. |
| **Add `~33–38` new `races/*.json` + `RACE_IDS`** | `system_content_world_ids.ts` (`194L` → `~230L`, `<300L`), `loader.ts`, `run-validator.ts`. | `bestiary_races_templates.test.ts:68` (`>= 75`) stays green. Corpus audit links exact matches. | `registry_index.ts` aliases for inverted compendium names. |
| **Extend `HusbandryYield` / `HusbandryVerbDefinition` with `requiredSelfTagsAll/None` + `RulesetContract.resolveActorHusbandryProfile?` + bind `default` livestock to `raceId`/`lifeCycle`** | `src/types/campaign/settlement.ts`, `vocabularies.ts`, `src/types/ruleset.types.ts`, `pasture.system.ts`, `dnd35e_ruleset.ts`. | **CRITICAL TEST CHECK:** `tests/economy/homestead_farming_livestock.test.ts` and `tests/social/lifecycle_reproduction_taming.test.ts` spawn `dairy_cow` and immediately test `milk` — when binding `default/entities.json` `dairy_cow` to `lifeCycle` + `requiredSelfTagsAll: ['gender:female', 'stage:adult']`, ensure `dairy_cow` template specifies `lifeCycle: { stageTableId: 'bovine', initialStageId: 'adult', genderId: 'female' }` (and `barn_chicken` `female` `adult`) so existing homestead tests pass deterministically AND bulls/calves are authentically unmilkable! | `public/data/campaigns/default/entities.json`, `stage_tables.json`, `species_compatibility.json`; `shroudgarde` campaign remains compatible because `requiredSelfTags*` are optional. |
| **Extend `DnD35IncomingDamageMultiplierSchema` (`effectTagsAll?`, `effectTagsNone?`) & Swarm combat primitives** | `races.ts`, `archetype_resolver.ts`, `dnd35e_damage_processor.ts`, `damage_vitality.ts`, `combat_exchange_roll_phase.ts`, `combat_exchange_phases.ts`, `spell_cast_resolver.ts`, `dnd35e_ranged_adapter.ts`. | All new fields optional → 100% backward compatible with `m222a_primitives_skills_conditions.test.ts` and save files. | Verify `breath_weapon_resolver.ts` & `psionics_resolver.ts` `'delivery:area'` tags. |
| **Add `ovine`, `caprine`, `porcine` to `stage_tables.json` & `species_compatibility.json`** | `loader.ts`, `run-validator.ts`, `reproduction.system.ts`, `age_stage.system.ts`. | Verify `run-validator.ts` passes across both `default` and `dnd35e-crypt` campaigns. | Sync `default` campaign showcase entities/tables where appropriate. |
| **Upgrade `source_inventory.ts` + backfill `compendium/monsters/**/*.md`** | `scripts/audit-dnd35e-corpus.ts`, `lane_generator.ts`, `validate-audit-catalogue.ts`. | Regenerates `monsters.jsonl`, `inventory.json`, `summary.md` with stable `sourcePath`/`entryId` for Wave 222E. | `docs/MILESTONES.md` progress notes in Phase 4. |

---

## 4. Detailed Bestiary & Corpus Audits

### 4.1 Existing 19 Non-Vocal / Mindless Races Carrying `"automaticLanguages": ["common"]`
1. `basilisk.json` (Int 2 Magical Beast)
2. `black_bear.json` (Int 2 Animal; speed `30` → SRD `40`)
3. `clay_golem.json` (Int `null` Construct)
4. `dire_bear.json` (Int 2 Animal; speed `30` → SRD `40`)
5. `dire_rat.json` (Int 1 Animal; speed `30` → SRD `40`, `climb: 20`)
6. `dire_wolf.json` (Int 2 Animal; speed `30` → SRD `50`)
7. `flesh_golem.json` (Int `null` Construct)
8. `gelatinous_cube.json` (Int `null` Ooze; speed `30` → SRD `15`)
9. `giant_centipede.json` (Int `null` Vermin; speed `30` → SRD `40`, `climb: 40`)
10. `giant_fire_beetle.json` (Int `null` Vermin)
11. `giant_spider.json` (Int `null` Vermin; add `climb: 20`)
12. `iron_golem.json` (Int `null` Construct)
13. `owlbear.json` (Int 2 Magical Beast)
14. `rust_monster.json` (Int 2 Aberration; speed `30` → SRD `40`)
15. `skeleton.json` (Int `null` Undead)
16. `stirge.json` (Int 1 Magical Beast; speed `30` → SRD `10`, `fly: 40`)
17. `stone_golem.json` (Int `null` Construct)
18. `wolf.json` (Int 2 Animal; speed `30` → SRD `50`, `senses: { lowLightVision: true, scent: true }`, `stageTableId: "wolf"`, racial `+4 Survival` tracking by scent)
19. `zombie.json` (Int `null` Undead)

**Additional existing animal repairs:**
- `riding_dog.json`: even SRD racial ability adjustments `{ str: 4, dex: 4, con: 4, int: -8, wis: 2, cha: -4 }`, `cr: 1`, `senses: { lowLightVision: true, scent: true }`, `stageTableId: "riding_dog"`, `automaticLanguages: []`.
- `badger.json`: `movementModes: { land: 30, burrow: 10 }`, `cr: 0.5`, `senses: { lowLightVision: true, scent: true }`.
- Familiar/small animals (`bat`, `cat`, `eagle`, `hawk`, `owl`, `rat`, `raven`, `toad`, `viper`, `weasel`): verify `automaticLanguages: []`, `cr`, `movementModes`, and `senses`.

### 4.2 Exact Wave 222D New Bestiary Roster (`32` Unambiguous Missing + Optional Additions)

| Bucket | Already Exists on Disk | Unambiguous Missing | Optional Additions (Confirm in §6) |
| --- | --- | --- | --- |
| **Bucket 1 — Livestock, Burden & Mounts** (`14` missing) | `riding_dog` (repair) | `cow`, `sheep`, `goat`, `pig`, `chicken`, `mule`, `donkey`, `light_horse`, `heavy_horse`, `light_warhorse`, `heavy_warhorse`, `pony`, `war_pony`, `camel` | `bison` (SRD CR 2, `cr_2/Bison.md` already in compendium!) |
| **Bucket 2 — Wilderness Predators & Ecology** (`12` missing) | `wolf`, `dire_wolf`, `black_bear`, `dire_bear`, `badger`, `owl`, `hawk`, `eagle`, `viper`, `giant_spider`, `owlbear`, `manticore`, `troll`, `ettin`, `hill_giant` | `rat_swarm`, `brown_bear`, `boar`, `dire_boar`, `wolverine`, `giant_eagle`, `constrictor_snake`, `monstrous_scorpion`, `ankheg`, `bulette`, `griffon`, `wyvern` | `falcon` (SRD Hawk covers Falcons; recommend keeping `hawk` canonical unless distinct `falcon` desired) |
| **Bucket 3 — Cultural & Dungeon Archetypes** (`6` missing) | `kobold`, `goblin`, `hobgoblin`, `bugbear`, `orc`, `gnoll`, `duergar`, `drow`, `gargoyle`, `minotaur`, `ogre`, `mind_flayer`, `wight`, `wraith`, `mummy`, `iron_golem`, `stone_golem`, `flesh_golem`, `clay_golem`, `balor`, `pit_fiend`, `marilith` | `lizardfolk`, `troglodyte`, `ogre_mage`, `vampire_spawn`, `mohrg`, `nightwalker` | Mid-CR iconic planar outsiders (`dretch` CR 2, `lantern_archon` CR 2, `bearded_devil` CR 5, `vrock` CR 9 — brings total to `37` matching `~38` target!) |

### 4.3 `compendium/monsters/` Structural Findings
- **Misfiled legacy CR folders:** `cr_16/Donkey.md` (CR 1/6), `cr_25/Pony.md` (CR 1/4), `cr_25/Owl.md` (CR 1/4), `cr_12/Rat.md` (CR 1/8), `cr_5/Badger.md` & `cr_5/Eagle.md` (CR 1/2), `cr_3/Dog.md` & `cr_3/Hawk.md` (CR 1/3). Backfilling **in-place** preserves `monsters.jsonl` `sourcePath`/`entryId` stability for Wave 222E.
- **Duplicate pairs:** `cr_2/Rat Swarm.md` + `cr_2/SWARM RAT.md`, `cr_1/Drow.md` + `cr_1/ELF DROW.md`, `cr_7/Hill Giant.md` + `cr_7/GIANT HILL.md`.
- **Missing `.md` files for SRD Wave 222D animals:** `Light Horse`, `Heavy Horse`, `Light Warhorse`, `Heavy Warhorse`, `War Pony`, `Riding Dog`, `Black Bear`, `Brown Bear`, `Constrictor Snake`, `Viper`, `Monstrous Spider`, `Monstrous Scorpion` → create in accurate CR folders (`under_1/`, `cr_1/`, `cr_2/`, `cr_4/`). Non-SRD PHB domestic livestock (`Cow`, `Sheep`, `Goat`, `Pig`, `Chicken`) stay out of the SRD compendium folder.

---

## 5. Task-Specific Research Considerations *(Self-Extending)*

1. **Deterministic Gender/Stage on `default` Campaign Livestock Fixtures:** Adding `requiredSelfTagsAll: ['gender:female', 'stage:adult']` to `milk` and `collect_egg` is biologically authentic, **but** any existing test (`homestead_farming_livestock.test.ts`) spawning `dairy_cow` or `barn_chicken` must deterministically spawn an adult female cow/hen (via explicit `lifeCycle: { stageTableId: 'bovine', initialStageId: 'adult', genderId: 'female' }` on `dairy_cow` and `poultry`/`adult`/`female` on `barn_chicken`), while generic `races/cow.json` rolls gender naturally (`female`/`male`) so bulls cannot be milked and calves cannot be milked until maturing to `adult`!
2. **Canonical `species:*` Tag Harmony Between Husbandry & Reproduction:** `default/entities.json` uses `species:bovine`, `species:ovine`, `species:poultry` and `species_compatibility.json` uses `bovine`, `poultry` — while `onDnD35eOffspringSynthesized` stamps `species:${targetRaceId}`. Ensuring `races/cow.json` carries `species:bovine`, `races/sheep.json` carries `species:ovine`, `races/goat.json` carries `species:caprine`, `races/pig.json` carries `species:porcine`, `races/chicken.json` carries `species:poultry`, and horses/ponies/donkeys/mules carry `species:equine` guarantees seamless matching across `PastureZone`, `husbandryVerbs`, `stage_tables.json`, and `species_compatibility.json`.
3. **Agricultural Yield Item Availability Across Campaigns:** `fresh_milk`, `raw_wool`, `barn_egg`, and `fertilized_egg` exist in `default` and `shroudgarde` campaigns, NOT in `public/data/rulesets/dnd35e/items/`. Promoting those 4 mundane items into Tier-3 `public/data/rulesets/dnd35e/items/` guarantees race-hydrated livestock never fail to spawn yields in `dnd35e-crypt` or new campaigns.
4. **Swarm Single-Target Spell Immunity Exception (SRD Mind-Affecting Hive Mind):** SRD Swarm Subtype grants immunity to single-target spells *except* mind-affecting spells against swarms with an Intelligence score and hive mind. Expressing `DND35E_RULE_KEY.ImmuneToSingleTargetSpells` as a `RuleOverride` on `subtypes/swarm.json` cleanly blocks single-target spells on Int 2 `rat_swarm` while remaining extensible via `condition` tags for future hive-mind swarms.
5. **SRD Statblock Verification Discipline:** Every new and repaired monster statblock (HD, BAB, Grapple, Saves, AC, Speed, Attacks, Special Attacks/Qualities, Abilities, Skills, Feats, CR, Advancement) will be cross-checked against canonical 3.5e SRD (`srd.dndtools.org` / `realmshelps.net`) before Phase 3 authoring.

---

## 6. Final Gate-1 Confirmation Checklist

The scope split between **Wave 222D** and **Task 222.6** is now recorded in both `docs/MILESTONES.md` and this document. Please confirm (or adjust) these **5 recommended Wave 222D defaults** to unlock **Phase 2 (`docs/implementation_plan.md`)**:

1. **Roster Additions (`37` new races total):** Include SRD **`bison`** (CR 2) + keep SRD **`hawk`** canonical (no redundant `falcon.json`) + add **4 mid-CR iconic planar outsiders** (`dretch` CR 2, `lantern_archon` CR 2, `bearded_devil` CR 5, `vrock` CR 9) alongside the 32 unambiguous missing creatures.
2. **All 19 Drifted Races:** Repair all 19 non-vocal/mindless `"automaticLanguages": ["common"]` races + the SRD speed/sense/ability fixes listed in §4.1.
3. **Swarm Combat Primitives:** Include all 3 lightweight declarative Tier-2 extensions (`effectTagsAll`/`effectTagsNone` + ranged damage-type fix, `hoof`/`swarm` + `autoHit` + `appliedConditionId` for Distraction `nauseated`, and `DND35E_RULE_KEY.ImmuneToSingleTargetSpells` on `subtypes/swarm.json`).
4. **Agricultural Yield Items:** Promote `fresh_milk`, `raw_wool`, `barn_egg`, and `fertilized_egg` to Tier-3 `public/data/rulesets/dnd35e/items/`.
5. **`compendium/monsters/` Backfill:** Backfill matching existing Wave 222D stubs **in-place** (keeping legacy `sourcePath`/`entryId` stable for Wave 222E) + create new accurate-CR `.md` files for the ~12 missing SRD Wave 222D monsters, keeping non-SRD PHB domestic livestock out of the SRD compendium folder.
