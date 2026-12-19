# Wave 222D — Implementation Plan (Phase 2: Concrete Solution Design)

**Milestone / Task:** Wave 222D (Task 222.4 — `docs/MILESTONES.md:2949–2953`)  
**Title:** SRD Bestiary, Domestic Livestock, Mounts, Swarm & `compendium/monsters/` Backfill  
**Research Basis:** Confirmed `docs/research_notes.md` (Pass 2) + Deferred Follow-Up Task 222.6 logged in `docs/MILESTONES.md`  
**Status:** Phase 2 Plan — Awaiting Explicit User Approval at Gate 2 (`AGENTS.md` §1)

---

## 1. Re-Evaluation of Generalizations Against Concrete Design

Every generalization confirmed in Research Pass 2 was re-tested against real interfaces, Zod schemas, dependency boundaries (`lint:arch`), and hot-loop constraints:

| Generalization | Concrete Code-Level Design & Reuse Contract | Explicit Non-Goals (Boundaries) | Still Right? |
| --- | --- | --- | --- |
| **1. Tier-1 `RulesetContract.resolveActorHusbandryProfile?` + Layer-A Tag-Gated Husbandry Yields** | Add optional `resolveActorHusbandryProfile?(state: Readonly<GameState>, entityId: EntityId): HusbandryProfile \| undefined` to `RulesetContract` (`src/types/ruleset.types.ts`). Add optional `requiredSelfTagsAll?: string[]` & `requiredSelfTagsNone?: string[]` to `HusbandryYieldSchema` (`settlement.ts`) and `HusbandryVerbDefinitionSchema` (`vocabularies.ts`). Centralize live tag projection (`collectActorHusbandryTags`) and predicate evaluation (`matchesHusbandryTagPredicates`) inside `pasture.system.ts` and enforce it across UI projection (`getValidHusbandryVerbsForEntity`), execution (`executeHusbandryVerb`), AND off-screen catch-up (`applyPastureHusbandryCatchUp`). | Do **not** embed static `HusbandryProfile` onto `HusbandryComponent` (zero save bloat). Do **not** add hardcoded `'female'` or `'adult'` checks in `pasture.system.ts` (strictly Layer-A tag predicates). Pasture-zone AI and autonomous cattle breeding remain deferred to Task 222.6. | **YES — Minimal, pure IoC, zero save bloat** |
| **2. Multi-Tag `DnD35IncomingDamageMultiplierSchema` + Ranged `damageType` Parity** | Extend `DnD35IncomingDamageMultiplierSchema` (`effect_system.types.ts:214`) with optional `effectTagsAll?: string[]` and `effectTagsNone?: string[]`. Update `mitigateIncomingDamage` (`damage_vitality.ts:147`) to evaluate `(any && all && none)` against `attackBypassTags` unioned with `[options.damageType]`. Add optional `damageType?: DnD35DamageType` to `resolveDnD35eRangedAttack` (`dnd35e_ranged_adapter.ts:92`, defaulting to `'piercing'`) and emit it in `inst.tags`. | Stay strictly inside Tier-2 Cartridge (`damage_vitality.ts`, `dnd35e_ranged_adapter.ts`). Do **not** touch Tier-1 Console combat. Optional fields keep existing multipliers 100% backward compatible. | **YES — Cleanest 15-line algebra for all Swarm & partial-resistance rules** |
| **3. Natural Attack Types (`hoof`, `swarm`), `autoHit`, `appliedConditionId` & `ImmuneToSingleTargetSpells`** | Extend `NaturalWeaponDescriptorSchema.naturalType` (`base_system.types.ts:148`) with `'hoof'` and `'swarm'` plus optional `autoHit?: boolean`. Extend `OnHitRiderDescriptorSchema` (`base_system.types.ts:123`) with optional `appliedConditionId?: DnD35ConditionId` and `durationRounds?: number`. Propagate `autoHit` through `NaturalWeaponLimbEntry` (`dnd35e_equipped_item_dag.ts`) → `StrikeEntry` (`attack_routine.ts`) → `combat_exchange_roll_phase.ts`. Add `DND35E_RULE_KEY.ImmuneToSingleTargetSpells = 'immune_to_single_target_spells'` (`protocol_keys.constants.ts`), authored on `subtypes/swarm.json`, checked in `spell_cast_resolver.ts` on single-target spells. | Do **not** build a multi-tile swarm-space-overlap movement subsystem or AoE-only targeting UI in Wave 222D. Keep `autoHit` scoped to bypassing the d20-vs-AC check (never crits; still respects concealment/DR/multipliers and triggers `OnHitRiderDescriptor`s). | **YES — Pure declarative Tier-2 primitives** |
| **4. Promote 4 Base Agricultural Yield Items to Tier-3 `public/data/rulesets/dnd35e/items/`** | Author `barn_egg.json`, `fertilized_egg.json`, `fresh_milk.json`, `raw_wool.json` under `public/data/rulesets/dnd35e/items/` and register in `system_content_item_ids_a_to_h.ts` / `i_to_z.ts`. Confirmed `src/core/loader.ts:462–466` merges `systemContent.items` before campaign `items.json`, so `default`/`shroudgarde` overrides remain intact while `dnd35e-crypt` and custom campaigns inherit them automatically. | Do **not** remove existing definitions from `default/items.json` or `shroudgarde/items.json` (zero risk to campaign-specific sprites/prices/descriptions). | **YES — Zero collision, verified in `loader.ts:462`** |
| **5. Corpus `source_inventory.ts` Monster Quality Classifier & In-Place Backfill** | Replace hardcoded `'stub'` in `classifyBaseDocumentQuality('monsters', doc)` and `extractMonsterEntries` (`source_inventory.ts:330, 442`) with deterministic SRD statblock field detection (`Hit Dice:`, `Armor Class:`, `Attack:`, `Abilities:`, `Saves:`, `Challenge Rating:` / markdown table equivalents). Add inverted-name aliases to `registry_index.ts` (`MONSTER_ALIASES`). Backfill existing Wave 222D stubs in-place + create ~12 missing SRD animal `.md` files in accurate CR directories. | Do **not** move or rename legacy misfiled CR stub files (`cr_16/Donkey.md`, `cr_25/Pony.md`) so `monsters.jsonl` `sourcePath`/`entryId` lineage stays intact for Wave 222E. Do **not** fabricate SRD `.md` files for non-SRD PHB livestock (`Cow`, `Sheep`, `Goat`, `Pig`, `Chicken`). | **YES — Deterministic, Wave 222E-safe** |

---

## 2. SPOC & Reuse Table (Scheduled in Step 1 Before Callers)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| **Actor Husbandry Profile Lookup** | **Extend** `resolveActorHusbandryProfile` (`pasture.system.ts:78`) + **Create** `resolveDnD35eActorHusbandryProfile` (`lifecycle_resolver.ts`, wired on `dnd35e_ruleset.ts`) | All 6 callers: `assignLivestockToPasture`, `getValidHusbandryVerbsForEntity`, `executeHusbandryVerb`, `applyPastureHusbandryCatchUp` (x2), `apply.system.ts:245` | Fixes race-hydrated livestock resolving `undefined`; prevents copying profiles into `HusbandryComponent` |
| **Live Husbandry Tag Predicate Check** | **Create** `collectActorHusbandryTags` & `matchesHusbandryTagPredicates` (`pasture.system.ts`) | `getValidHusbandryVerbsForEntity`, `executeHusbandryVerb`, `applyPastureHusbandryCatchUp`, `isCustomHusbandryVerbApplicable` | Prevents calves/bulls from accumulating ready `milk` yields or UI verbs; eliminates duplicate tag-gathering loops |
| **Clade-Tag Species Pattern Matching** | **Extend** `matchesSpeciesPattern` (`reproduction.system.ts:191`) | All reproduction rule matching (`findMatchingSpeciesCompatibilityRule`) | Allows race-hydrated actors (`speciesKey: "cow"`, tag `"species:bovine"`) to match clade rules (`speciesA: "bovine"`, `"equine"`, `"poultry"`) without duplicating rules per race |
| **Multi-Tag Damage Multipliers** | **Extend** `mitigateIncomingDamage` (`damage_vitality.ts:93`) + **Reuse** `collectRaceIncomingDamageMultipliers` (`races.ts:47`) | `dnd35e_damage_processor.ts:144`, `retaliation_resolver.ts:116`, `combat_exchange_phases.ts:311` | Eliminates need for Swarm-specific `if (subtype === 'swarm')` damage math |
| **Ranged Damage Type Tagging** | **Extend** `resolveDnD35eRangedAttack` (`dnd35e_ranged_adapter.ts:88`) | All ranged weapon hits queued into `processDnD35eDamage` | Removes hardcoded `'piercing'` bug so Slings (`bludgeoning`) deal full 1.0x damage to Tiny Swarms |
| **Swarm Auto-Hit & Rider Condition Application** | **Extend** `resolveAttackRollPhase` (`combat_exchange_roll_phase.ts`) & `applyOnHitRiders` (`combat_exchange_phases.ts:324`) | All natural attacks carrying `autoHit: true` or `appliedConditionId` | Eliminates special-case Distraction/Swarm code; reuses `applyConditionWithEscalation` |
| **Single-Target Spell Immunity** | **Extend** `executeDnD35eSpellCast` (`spell_cast_resolver.ts:1076`) via `DND35E_RULE_KEY.ImmuneToSingleTargetSpells` | Single-target spells targeting any actor with active `RuleOverride` | Prevents hardcoded `subtype:swarm` checks inside spell casting |
| **Non-Vocal Animal Automatic Languages** | **Reuse** `resolveRaceAutomaticLanguages` (`races.ts:33`) | `races.ts:401`, `archetype_resolver.ts:205`, `DnD35eInspector.tsx:331` | Repaired by fixing the 19 drifted `races/*.json` files (`automaticLanguages: []`) |
| **Monster Corpus Classification & Registry Linking** | **Extend** `classifyBaseDocumentQuality` + `extractMonsterEntries` (`source_inventory.ts`) & `buildArtifactIndex` (`registry_index.ts`) | `scripts/audit-dnd35e-corpus.ts`, `scripts/validate-audit-catalogue.ts` | Replaces hardcoded `'stub'` bypass; links inverted SRD titles (`EAGLE GIANT`, `SWARM RAT`, `GOLEM IRON`) to `races/*.json` |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| **Only adult female cows/goats can be milked; only adult hens lay eggs** | `if (species === 'cow' && gender !== 'female') return false;` | `requiredSelfTagsAll: ["gender:female", "stage:adult"]` on `HusbandryYieldSchema` | **YES** — any mod race/verb uses the same tag predicate |
| **Tiny Swarm takes 0.5x piercing/slashing weapons, 1.0x bludgeoning, 1.5x AoE/splash** | `if (subtypes.includes('swarm') && size === 'tiny') ...` | `subtypes/swarm.json`: `{ effectTagsAny: ["delivery:area", "splash"], multiplier: 1.5 }`; `races/rat_swarm.json`: `{ effectTagsAny: ["piercing", "slashing"], effectTagsAll: ["physical"], effectTagsNone: ["delivery:area", "splash"], multiplier: 0.5 }` | **YES** — Diminutive/Fine Swarms author `multiplier: 0` in JSON with zero `.ts` changes |
| **Swarm automatic damage (no attack roll, no crits)** | `if (naturalType === 'swarm') hit = true;` | `autoHit: true` on `NaturalWeaponDescriptorSchema` | **YES** — any future swarm or automatic-contact hazard uses `autoHit: true` |
| **Swarm Distraction (Ex) inflicts `nauseated` on failed Fort save** | `if (riderId === 'distraction') cond = 'nauseated';` | `appliedConditionId: "nauseated"` + `durationRounds: 1` on `OnHitRiderDescriptorSchema` | **YES** — Troglodyte Stench or any custom rider sets `appliedConditionId` in JSON |
| **Swarm immunity to single-target spells** | `if (targetTags.includes('subtype:swarm')) continue;` | `ruleOverrides: [{ ruleKey: "immune_to_single_target_spells", value: true }]` on `subtypes/swarm.json` | **YES** — any template/item/spell can grant the same `RuleOverride` |
| **Hoof & Swarm natural attacks** | Fake `'slam'` or `'bite'` on horses and swarms | Canonical `'hoof'` and `'swarm'` values on `NaturalWeaponDescriptorSchema.naturalType` | **YES** — canonical SRD enum values |

**Hot-Loop Zod Discipline:** Zero uncached `.parse()` added in turn/DAG/render loops. All new optional fields extend existing load-time-validated schemas (`HusbandryYieldSchema`, `HusbandryVerbDefinitionSchema`, `DnD35IncomingDamageMultiplierSchema`, `NaturalWeaponDescriptorSchema`, `OnHitRiderDescriptorSchema`), cached via `getDnD35SystemContent` `WeakMap`.

---

## 4. Concrete File-by-File Plan & Integration Snippets

### Step 1 — Tier-1 Console & Tier-2 Cartridge SPOC Extensions (Engine Foundations)

#### 1A. Tier-1 Console Husbandry Tag Predicates & `RulesetContract` Fallback
1. **`src/types/campaign/settlement.ts` (`HusbandryYieldSchema`, lines 90–96):**
   ```ts
   export const HusbandryYieldSchema = z.object({
     verb: z.string().min(1),
     itemId: zRef('item', { inlineCreateTarget: 'item', workbenchGroup: 'settlement_workbench' }).min(1),
     intervalTurns: z.number().int().positive().default(400),
     baseCount: z.number().int().positive().default(1),
     requiresFed: z.boolean().default(true),
     requiredSelfTagsAll: zTagArray().optional(),
     requiredSelfTagsNone: zTagArray().optional()
   });
   ```
2. **`src/types/campaign/vocabularies.ts` (`HusbandryVerbDefinitionSchema`, lines 142–157):**
   Add optional `requiredSelfTagsAll: zTagArray().optional()` and `requiredSelfTagsNone: zTagArray().optional()`.
3. **`src/types/ruleset.types.ts` (`RulesetContract`):**
   Add optional method:
   ```ts
   /** Resolves a cartridge-backed default `HusbandryProfile` (e.g., from an actor's race) when the entity template omits one. */
   resolveActorHusbandryProfile?(state: Readonly<GameState>, entityId: EntityId): HusbandryProfile | undefined;
   ```
4. **`src/systems/labor/pasture.system.ts`:**
   - Import `getActiveRuleset` (`../../rulesets/registry.ts`) and `collectActiveLifeStageEffects` (`../lifecycle/age_stage.system.ts`) — verify downward dependency compliance (`systems/labor → rulesets/registry` & `systems/lifecycle`; confirm `lint:arch` allows it, checking existing imports in `systems/`!).
   - Update `resolveActorHusbandryProfile`:
     ```ts
     export function resolveActorHusbandryProfile(
       state: Readonly<GameState>,
       entityId: EntityId
     ): HusbandryProfile | undefined {
       const tplComp = getComponent(state, entityId, ComponentType.Template) as TemplateComponent | undefined;
       const templateProfile = tplComp ? state.campaign.entities[tplComp.templateId]?.husbandryProfile : undefined;
       if (templateProfile) return templateProfile;
       return getActiveRuleset(state as GameState).resolveActorHusbandryProfile?.(state, entityId);
     }
     ```
   - Add shared tag-projection + predicate helper:
     ```ts
     function collectActorHusbandryTags(
       state: Readonly<GameState>,
       entityId: EntityId,
       husbandry?: HusbandryComponent,
       profile?: HusbandryProfile
     ): ReadonlySet<string> {
       const tags = new Set<string>(
         (getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? []
       );
       if (husbandry?.speciesTag) tags.add(husbandry.speciesTag);
       if (profile?.speciesTag) tags.add(profile.speciesTag);
       const stageProj = collectActiveLifeStageEffects(state, entityId);
       if (stageProj) {
         for (const t of stageProj.grantedTags) tags.add(t);
       }
       const rulesetTags = getActiveRuleset(state as GameState).resolveActorEffectiveTags?.(state, entityId);
       if (rulesetTags) {
         for (const t of rulesetTags) tags.add(t);
       }
       return tags;
     }

     function matchesHusbandryTagPredicates(
       actorTags: ReadonlySet<string>,
       requiredAll?: ReadonlyArray<string>,
       requiredNone?: ReadonlyArray<string>
     ): boolean {
       if (requiredAll && requiredAll.some((t) => !actorTags.has(t))) return false;
       if (requiredNone && requiredNone.some((t) => actorTags.has(t))) return false;
       return true;
     }
     ```
   - Enforce `matchesHusbandryTagPredicates` inside:
     - `isCustomHusbandryVerbApplicable`
     - `getValidHusbandryVerbsForEntity` (for each `yieldDef`)
     - `executeHusbandryVerb` (before spawning yield items)
     - `applyPastureHusbandryCatchUp` (before marking `nextReady[yieldDef.verb] = true` or abstracting surplus to treasury!)
5. **`src/rulesets/dnd35e/lifecycle_resolver.ts` & `src/rulesets/dnd35e/dnd35e_ruleset.ts`:**
   - Export `resolveDnD35eActorHusbandryProfile(state, entityId)`: reads `getDnD35EntityData(state, entityId).raceId` (or `template.rulesetData.raceId`) → returns `getDnD35Race(state.campaign.systemContent, raceId)?.defaultHusbandryProfile`.
   - Wire `resolveActorHusbandryProfile: resolveDnD35eActorHusbandryProfile` onto `dnd35eRuleset` in `dnd35e_ruleset.ts`.
6. **`src/systems/lifecycle/reproduction.system.ts` (`matchesSpeciesPattern`, line 191):**
   - Add 1-line clade-tag check so race-hydrated actors (whose `speciesKey` is their `raceId`, e.g. `'cow'` or `'light_horse'`, while carrying `species:bovine` / `species:equine` tags) continue matching clade-level compatibility rules (`speciesA: 'bovine'`, `'equine'`, `'poultry'`):
     ```ts
     if (!pattern.startsWith(TAG_PREFIX_SPECIES) && actorTags.includes(`${TAG_PREFIX_SPECIES}${pattern}`)) {
       return true;
     }
     ```

#### 1B. Tier-2 Cartridge Swarm & Multi-Tag Damage / Natural Attack Primitives
1. **`src/rulesets/dnd35e/constants/protocol_keys.constants.ts`:**
   - Add `ImmuneToSingleTargetSpells: 'immune_to_single_target_spells'` to `DND35E_RULE_KEY`.
   - Add `Swarm: 'subtype:swarm'` to `DND35E_SUBTYPE_TAG`.
2. **`src/rulesets/dnd35e/types/system/effect_system.types.ts` (`DnD35IncomingDamageMultiplierSchema`, line 214):**
   ```ts
   export const DnD35IncomingDamageMultiplierSchema = z.object({
     effectTagsAny: z.array(z.string().min(1)).min(1),
     effectTagsAll: z.array(z.string().min(1)).optional(),
     effectTagsNone: z.array(z.string().min(1)).optional(),
     multiplier: z.number().min(0).max(5)
   });
   ```
3. **`src/rulesets/dnd35e/combat/damage_vitality.ts` (`mitigateIncomingDamage`, lines 103–160):**
   - Update `incomingDamageMultipliers` option type to accept optional `effectTagsAll` and `effectTagsNone`.
   - Evaluate against `effectiveAttackTags = new Set([...options.attackBypassTags, options.damageType])`:
     ```ts
     const effectiveAttackTags = new Set<string>([...options.attackBypassTags, options.damageType]);
     for (const multRule of options.incomingDamageMultipliers ?? []) {
       const matchesAny = multRule.effectTagsAny.some((tag) => effectiveAttackTags.has(tag));
       if (!matchesAny) continue;
       const matchesAll =
         !multRule.effectTagsAll || multRule.effectTagsAll.every((tag) => effectiveAttackTags.has(tag));
       if (!matchesAll) continue;
       const matchesNone =
         !multRule.effectTagsNone || multRule.effectTagsNone.every((tag) => !effectiveAttackTags.has(tag));
       if (!matchesNone) continue;
       workingDamage = dndFloor(workingDamage * multRule.multiplier);
       if (workingDamage <= 0) {
         return {
           finalDamage: 0,
           drAbsorbed: 0,
           resistanceAbsorbed: options.rawDamage,
           absorptionAbsorbed: 0,
           suppressSecondaryInjuryRiders: true
         };
       }
     }
     ```
4. **`src/rulesets/dnd35e/cartridge/dnd35e_ranged_adapter.ts` (lines 92–119 & 387):**
   - Add optional `readonly damageType?: DnD35DamageType | undefined;` to `options`.
   - Replace hardcoded `'piercing'` at line 387 with `options.damageType ?? 'piercing'` (and check callers in `dnd35e_combat_adapter.ts` / `combat_exchange_pipeline.ts` to forward weapon `damageType` if invoked there).
5. **`src/rulesets/dnd35e/types/system/base_system.types.ts`:**
   - `NaturalWeaponDescriptorSchema.naturalType`: add `'hoof'` and `'swarm'`.
   - `NaturalWeaponDescriptorSchema`: add `autoHit: z.boolean().optional()`.
   - `OnHitRiderDescriptorSchema`: add `appliedConditionId: DnD35ConditionIdSchema.optional()` (or `z.string().optional()` if circular — check `base_system.types.ts` imports; avoid circular imports by using `DnD35ConditionId` enum/schema from `base_system.types.ts` or string validated against `DnD35ConditionId`!) and `durationRounds: z.number().int().positive().optional()`.
6. **`src/rulesets/dnd35e/cartridge/dnd35e_equipped_item_dag.ts` & `src/rulesets/dnd35e/combat/attack_routine.ts` & `combat_exchange_roll_phase.ts`:**
   - Propagate `autoHit?: boolean` from `NaturalWeaponDescriptor` → `NaturalWeaponLimbEntry` → `StrikeEntry` (using `exactOptionalPropertyTypes` conditional spread).
   - In `combat_exchange_roll_phase.ts`: when `strike.autoHit === true`, bypass the d20 attack roll vs AC (compute weapon damage directly with `hit: true`, `isCriticalThreat: false`, `isCriticalConfirmed: false`, `missedDueToConcealment: false` — still honoring `effectiveFlatDamageBonus` = 0 if swarm has no STR bonus, or standard `strike.weaponDice`!).
   - In `combat_exchange_phases.ts:378–388`: honor `rider.appliedConditionId` when present (falling back to `rider.type === 'paralysis' ? 'paralyzed' : 'sickened'`).
7. **`src/rulesets/dnd35e/magic/spell_cast_resolver.ts` (around line 1076):**
   - When `spell.aoeShape === 'single' && spell.aoeRadiusFt <= 0` and `targetDag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.ImmuneToSingleTargetSpells && r.value === true)` (and `targetId !== casterId`): log `"Target is immune to single-target spells!"` and `continue` (respecting SRD Swarm immunity to single-target spells while Area spells like *Fireball* pass straight through and receive `1.5x` via `delivery:area`!).
   - Also check `breath_weapon_resolver.ts` and `psionics_resolver.ts` AoE damage queues to confirm they emit `DND35E_DELIVERY_TAG.Area` (`'delivery:area'`).

---

### Step 2 — Author `subtypes/swarm.json`, Tier-3 Yield Items, `stage_tables.json` & `species_compatibility.json`

1. **`public/data/rulesets/dnd35e/subtypes/swarm.json` + `'swarm'` in `SUBTYPE_IDS` (`system_content_files.ts:129`):**
   - `id: "swarm"`, `name: "Swarm Subtype"`.
   - `immunities: ["critical_hits", "flanking", "trip", "bull_rush", "grapple"]`.
   - `incomingDamageMultipliers: [{ effectTagsAny: ["delivery:area", "splash"], multiplier: 1.5 }]`.
   - `traitBundles`: declarative `RuleOverride` `{ ruleKey: "immune_to_single_target_spells", value: true }`.
2. **Promote 4 Base Agricultural Yield Items into `public/data/rulesets/dnd35e/items/`:**
   - `barn_egg.json`, `fertilized_egg.json`, `fresh_milk.json`, `raw_wool.json` (matching canonical schemas and tags from `default/items.json`, registered in `system_content_item_ids_a_to_h.ts` & `system_content_item_ids_i_to_z.ts`).
3. **`public/data/rulesets/dnd35e/stage_tables.json`:**
   - Add **`ovine`** (Lamb → Adult Sheep → Aged), **`caprine`** (Kid → Adult Goat → Aged), **`porcine`** (Piglet → Adult Pig → Aged), all with `provenance: "simulation_assumption"`, accurate `canReproduce` stages (`juvenile: false`, `adult: true`), and canonical `grantedTags` (`stage:juvenile`, `stage:adult`, `stage:old`, `species:ovine` / `species:caprine` / `species:porcine`).
   - Verify existing `bovine`, `poultry`, `horse`, `wolf`, `riding_dog` stage tables emit `stage:adult` / `stage:juvenile` cleanly.
4. **`public/data/rulesets/dnd35e/species_compatibility.json`:**
   - Add **`ovine_lamb`** (`speciesA: "ovine"`, `speciesB: "ovine"`), **`caprine_kid`** (`speciesA: "caprine"`, `speciesB: "caprine"`), **`porcine_litter`** (`speciesA: "porcine"`, `speciesB: "porcine"`), and **`horse_foal`** (`speciesA: "equine"`, `speciesB: "equine"`, `raceId: "light_horse"`).
   - Also update `bovine_calf` (`raceId: "cow"`) and `chicken_clutch` (`raceId: "chicken"`) so offspring carry canonical `raceId`s!
5. **`public/data/campaigns/default/entities.json` (Showcase Alignment):**
   - Bind `dairy_cow` (`rulesetData: { raceId: "cow" }`, `lifeCycle: { stageTableId: "bovine", initialStageId: "adult", genderId: "female" }`, `milk` yield with `requiredSelfTagsAll: ["gender:female", "stage:adult"]`),
   - Bind `wool_sheep` (`rulesetData: { raceId: "sheep" }`, `lifeCycle: { stageTableId: "ovine", initialStageId: "adult" }`, `shear` yield with `requiredSelfTagsAll: ["stage:adult"]`),
   - Bind `barn_chicken` (`rulesetData: { raceId: "chicken" }`, `lifeCycle: { stageTableId: "poultry", initialStageId: "adult", genderId: "female" }`, `collect_egg` yield with `requiredSelfTagsAll: ["gender:female", "stage:adult"]`).
   - Add `farm_goat` (`raceId: "goat"`) and `farm_pig` (`raceId: "pig"`) templates in `default/entities.json` so `species_compatibility.json` (`caprine_kid`, `porcine_litter`) has valid showcase templates in `default` campaign (matching `dairy_cow` / `wool_sheep` / `barn_chicken`!).

---

### Step 3 — Repair All 19 Drifted Existing Races + Existing Animals/Familiars

Repair in-place (preserving existing IDs and advancement test invariants):
- **All 19 non-vocal/mindless races** (`automaticLanguages: []`): `basilisk`, `black_bear`, `clay_golem`, `dire_bear`, `dire_rat`, `dire_wolf`, `flesh_golem`, `gelatinous_cube`, `giant_centipede`, `giant_fire_beetle`, `giant_spider`, `iron_golem`, `owlbear`, `rust_monster`, `skeleton`, `stirge`, `stone_golem`, `wolf`, `zombie`.
- **SRD speed, ability, sense & trait corrections:**
  - `wolf.json`: `baseLandSpeedFt: 50`, `movementModes: { land: 50 }`, `senses: { lowLightVision: true, scent: true }`, `stageTableId: "wolf"`, `automaticLanguages: []`, racial `+4 Survival` tracking by scent (keep `abilityAdjustments` identical so `bestiary_races_templates.test.ts:298` Wolf 4-HD advancement passes!).
  - `riding_dog.json`: even SRD racial adjustments `{ str: 4, dex: 4, con: 4, int: -8, wis: 2, cha: -4 }`, `cr: 1`, `baseLandSpeedFt: 40`, `movementModes: { land: 40 }`, `senses: { lowLightVision: true, scent: true }`, `stageTableId: "riding_dog"`, `automaticLanguages: []`, `feats: ["alertness", "track"]`.
  - `dire_wolf.json`: speed `50`, `senses: { lowLightVision: true, scent: true }`.
  - `black_bear.json` & `dire_bear.json`: speed `40`, `senses: { lowLightVision: true, scent: true }`.
  - `dire_rat.json`: speed `40`, `movementModes: { land: 40, climb: 20 }`, `senses: { lowLightVision: true, scent: true }`.
  - `badger.json`: `movementModes: { land: 30, burrow: 10 }`, `cr: 0.5`, `senses: { lowLightVision: true, scent: true }`.
  - `gelatinous_cube.json`: speed `15`, `senses: { blindsightRangeFt: 60 }`.
  - `giant_centipede.json`: speed `40`, `movementModes: { land: 40, climb: 40 }`, `senses: { darkvisionRangeFt: 60 }`.
  - `giant_spider.json`: `movementModes: { land: 30, climb: 20 }`, `senses: { darkvisionRangeFt: 60 }`.
  - `rust_monster.json`: speed `40`, `senses: { darkvisionRangeFt: 60, scent: true }`.
  - `stirge.json`: `baseLandSpeedFt: 10`, `movementModes: { land: 10, fly: 40 }`, `senses: { darkvisionRangeFt: 60, lowLightVision: true }`.
  - Familiar animals (`bat`, `cat`, `eagle`, `hawk`, `owl`, `rat`, `raven`, `toad`, `viper`, `weasel`): verify `automaticLanguages: []`, SRD `cr`, `movementModes`, and `senses`.

---

### Step 4 — Author All 37 New SRD / Livestock Races & Register in `RACE_IDS`

Author verified 3.5e SRD statblocks in `public/data/rulesets/dnd35e/races/<id>.json` and add all 37 IDs to `RACE_IDS` in `src/rulesets/dnd35e/system_content_world_ids.ts` (`194L → 231L`, stays `< 250L`):

- **Bucket 1 — Domestic Livestock, Beasts of Burden & Mounts (15):**
  1. `cow.json` (Large Animal, 2 HD, CR 1/2, `species:bovine`, `stageTableId: "bovine"`, `defaultHusbandryProfile` with `milk` gated by `requiredSelfTagsAll: ["gender:female", "stage:adult"]`, `sourceOrigin: "non_srd"`)
  2. `bison.json` (Large Animal, 5 HD, CR 2, SRD MM, `species:bovine`, `stageTableId: "bovine"`, gore `1d8`, Stampede, `sourceOrigin: "srd"`)
  3. `sheep.json` (Medium Animal, 1 HD, CR 1/4, `species:ovine`, `stageTableId: "ovine"`, `defaultHusbandryProfile` with `shear` gated by `requiredSelfTagsAll: ["stage:adult"]`, `sourceOrigin: "non_srd"`)
  4. `goat.json` (Small Animal, 1 HD, CR 1/4, `species:caprine`, `stageTableId: "caprine"`, `defaultHusbandryProfile` with `milk` gated by `requiredSelfTagsAll: ["gender:female", "stage:adult"]`, gore `1d4`, `sourceOrigin: "non_srd"`)
  5. `pig.json` (Medium Animal, 1 HD, CR 1/3, `species:porcine`, `stageTableId: "porcine"`, `defaultHusbandryProfile` `feedTags: ["feed:livestock", "grain", "food"]`, bite `1d4`, `sourceOrigin: "non_srd"`)
  6. `chicken.json` (Tiny Animal, 1/2 HD [1 RHD low HP], CR 1/8, `species:poultry`, `stageTableId: "poultry"`, `defaultHusbandryProfile` with `collect_egg` gated by `requiredSelfTagsAll: ["gender:female", "stage:adult"]`, `sourceOrigin: "non_srd"`)
  7. `mule.json` (Large Animal, 3 HD, CR 1, SRD MM, 2 hooves `1d4`, `species:equine`, `stageTableId: "horse"`, speed 30)
  8. `donkey.json` (Medium Animal, 2 HD, CR 1/6, SRD MM, bite `1d2`, `species:equine`, `stageTableId: "horse"`, speed 30)
  9. `light_horse.json` (Large Animal, 3 HD, CR 1, SRD MM, 2 hooves `1d4`, speed 60, `species:equine`, `stageTableId: "horse"`)
  10. `heavy_horse.json` (Large Animal, 3 HD, CR 1, SRD MM, 2 hooves `1d6`, speed 50, `species:equine`, `stageTableId: "horse"`)
  11. `light_warhorse.json` (Large Animal, 3 HD, CR 1, SRD MM, 2 hooves `1d4` + bite `1d3`, speed 60, `species:equine`, `stageTableId: "horse"`)
  12. `heavy_warhorse.json` (Large Animal, 4 HD, CR 2, SRD MM, 2 hooves `1d6` + bite `1d4`, speed 50, `species:equine`, `stageTableId: "horse"`)
  13. `pony.json` (Medium Animal, 2 HD, CR 1/4, SRD MM, 2 hooves `1d3`, speed 40, `species:equine`, `stageTableId: "horse"`)
  14. `war_pony.json` (Medium Animal, 2 HD, CR 1/2, SRD MM, 2 hooves `1d3`, speed 40, `species:equine`, `stageTableId: "horse"`)
  15. `camel.json` (Large Animal, 3 HD, CR 1, SRD MM, bite `1d4`, speed 50, Endurance)

- **Bucket 2 — Regional Wilderness Predators & Ecology (12):**
  16. `rat_swarm.json` (Tiny Animal `[swarm]`, 4 HD, CR 2, `incomingDamageMultipliers`: `0.5x` `piercing`/`slashing` `physical` non-area/splash; `swarm` `autoHit: true` `1d6` + Filth Fever DC 12 `disease` + Distraction DC 12 `appliedConditionId: "nauseated"`, speed 15 / climb 15 / swim 15, Scent, Low-Light Vision)
  17. `brown_bear.json` (Large Animal, 6 HD, CR 4, 2 claws `1d8` + bite `2d6`, speed 40, `advancementByHitDice` 7–10 Large)
  18. `boar.json` (Medium Animal, 3 HD, CR 2, gore `1d8`, speed 40, Ferocity `act_while_negative_hp`, `advancementByHitDice` 4–5 Medium)
  19. `dire_boar.json` (Large Animal, 7 HD, CR 4, gore `1d8`, speed 40, Ferocity `act_while_negative_hp`, `advancementByHitDice` 8–16 Large / 17–21 Huge)
  20. `wolverine.json` (Medium Animal, 3 HD, CR 2, 2 claws `1d4` + bite `1d6`, speed 30 / burrow 10 / climb 10, `advancementByHitDice` 4–5 Large)
  21. `giant_eagle.json` (Large Magical Beast, 4 HD, CR 3, 2 claws `1d6` + bite `1d8`, speed 10 / fly 80, Int 10, Common + Auran, `advancementByHitDice` 5–8 Large / 9–12 Huge)
  22. `constrictor_snake.json` (Medium Animal, 3 HD, CR 2, bite `1d3`, speed 20 / climb 20 / swim 20, `advancementByHitDice` 4–5 Medium / 6–10 Large)
  23. `monstrous_scorpion.json` (Medium Vermin, 2 HD, CR 1, 2 claws `1d4` + sting `1d4` w/ poison DC 12 `1d3 Con`, speed 40, Darkvision 60 + Tremorsense 60, `advancementByHitDice` 3–4 Medium / 5–8 Large)
  24. `ankheg.json` (Large Magical Beast, 3 HD, CR 3, bite `2d6` + acid `1d4`, acid spit breath weapon `4d4` acid Ref DC 14, speed 30 / burrow 20, Darkvision 60 + Tremorsense 60, `advancementByHitDice` 4 Large / 5–9 Huge)
  25. `bulette.json` (Huge Magical Beast, 9 HD, CR 7, bite `2d8` + 2 claws `2d6`, speed 40 / burrow 10, Darkvision 60 + Tremorsense 60 + Scent, `advancementByHitDice` 10–16 Huge / 17–27 Gargantuan)
  26. `griffon.json` (Large Magical Beast, 7 HD, CR 4, bite `2d6` + 2 claws `1d4`, speed 30 / fly 80, Darkvision 60 + Low-Light + Scent, `advancementByHitDice` 8–10 Large / 11–21 Huge)
  27. `wyvern.json` (Huge Dragon, 7 HD, CR 6, sting `1d6` w/ poison DC 17 `2d6 Con` + bite `2d8` + 2 wings `1d8` + 2 talons `2d6`, speed 20 / fly 60, Darkvision 60 + Scent, Draconic, `advancementByHitDice` 8–10 Huge / 11–21 Gargantuan)

- **Bucket 3 — Signature Cultural, Dungeon & Mid-CR Planar Archetypes (10):**
  28. `lizardfolk.json` (Medium Humanoid `[reptilian]`, 2 HD, LA +1, CR 1, 2 claws `1d4` + bite `1d4`, NA +5, Hold Breath, Draconic, `playable: true`)
  29. `troglodyte.json` (Medium Humanoid `[reptilian]`, 2 HD, LA +2, CR 1, 2 claws `1d4` + bite `1d4`, NA +6, Darkvision 90, Stench `passiveAura` Fort DC 13 `sickened`, Draconic, `playable: true`)
  30. `ogre_mage.json` (Large Giant, 5 HD, LA +7, CR 8, Regeneration 5 [fire/acid], SR 19, Flight 40, Darkvision 90, Giant + Common, SLAs: `darkness`, `invisibility`, `charm_person`, `cone_of_cold`, `gaseous_form`, `sleep`)
  31. `vampire_spawn.json` (Medium Undead, 4 HD, CR 4, DR 5/silver, Cold/Elec Resist 10, Fast Healing 2, Turn Resistance +2, slam `1d6` + Energy Drain DC 14 `1 negative level`, Common)
  32. `mohrg.json` (Medium Undead, 14 HD, CR 8, slam `1d6` + tongue paralyzing touch DC 17 `paralysis`, NA +9, Darkvision 60, `advancementByHitDice` 15–21 Medium / 22–28 Large)
  33. `nightwalker.json` (Huge Undead `[extraplanar]`, 21 HD, CR 16, DR 15/silver and magic, SR 29, Cold immunity, 2 slams `2d6`, Darkvision 60, Abyssal/Common/Infernal, SLAs: `contagion`, `deeper_darkness`, `detect_magic`, `haste`, `see_invisibility`, `unholy_blight`, `confusion`, `hold_monster`, `invisibility`, `cone_of_cold`, `finger_of_death`, `plane_shift`)
  34. `dretch.json` (Small Outsider `[chaotic, evil, extraplanar]`, 2 HD, CR 2, DR 5/cold_iron or good, Fire/Acid/Cold Resist 10, Electricity/Poison immune, 2 claws `1d6` + bite `1d4`, SLAs: `scare`, `stinking_cloud`, Abyssal)
  35. `lantern_archon.json` (Small Outsider `[archon, extraplanar, good, lawful]`, 1 HD, CR 2, DR 10/evil and magic, Electricity/Petrification immune, fly 60, Light Ray `1d6` ranged touch, SLAs: `aid`, `detect_evil`, `continual_flame`, Celestial/Draconic/Infernal)
  36. `bearded_devil.json` (Medium Outsider `[baatezu, evil, extraplanar, lawful]`, 6 HD, CR 5, DR 5/silver or good, SR 17, Fire/Poison immune, Acid/Cold Resist 10, 2 claws `1d6` + glaive infernal wound, Infernal/Celestial/Draconic)
  37. `vrock.json` (Large Outsider `[chaotic, evil, extraplanar]`, 10 HD, CR 9, DR 10/good, SR 17, Electricity/Poison immune, Acid/Cold/Fire Resist 10, speed 30 / fly 50, 2 claws `2d6` + bite `1d8` + 2 talons `1d6`, SLAs: `mirror_image`, `heroism`, `greater_teleport`, Abyssal/Celestial/Draconic)

*(Note: Verify every SLA `spellId` referenced on `ogre_mage`, `nightwalker`, `dretch`, `lantern_archon`, `vrock` exists in `public/data/rulesets/dnd35e/spells/` before writing JSON, omitting any spell not yet in `spells/*.json` so `run-validator.ts` passes with 0 errors!)*

---

### Step 5 — Upgrade `source_inventory.ts`, `registry_index.ts` & Backfill `compendium/monsters/**/*.md`

1. **`scripts/audit-dnd35e-corpus/source_inventory.ts`:**
   - Replace hardcoded `'stub'` in `classifyBaseDocumentQuality('monsters', document)` and `extractMonsterEntries(documents)` with genuine Markdown statblock verification:
     ```ts
     case 'monsters': {
       const requiredFields = [
         /Hit Dice:/i,
         /Armor Class:/i,
         /Attack:/i,
         /Saves:/i,
         /Abilities:/i,
         /Challenge Rating:/i
       ];
       const matchedCount = requiredFields.filter((pattern) => pattern.test(text)).length;
       if (matchedCount === requiredFields.length) {
         return { quality: 'complete', limitations };
       }
       if (matchedCount >= 3) {
         limitations.push('Partial monster statblock; one or more core SRD statblock fields are absent.');
         return { quality: 'partial', limitations };
       }
       limitations.push(
         'Sparse extracted stat-block stub; complete ability scores, attacks, saves, skills, feats, and special qualities are unavailable.'
       );
       return { quality: 'stub', limitations };
     }
     ```
   - Update `extractMonsterEntries` to call `classifyBaseDocumentQuality('monsters', document)` instead of hardcoding `'stub'`.
2. **`scripts/audit-dnd35e-corpus/registry_index.ts`:**
   - Add `MONSTER_ALIASES` for inverted/legacy compendium titles (`SWARM RAT` → `rat_swarm`, `EAGLE GIANT` → `giant_eagle`, `GOLEM IRON` → `iron_golem`, `GOLEM STONE` → `stone_golem`, `GOLEM FLESH` → `flesh_golem`, `GOLEM CLAY` → `clay_golem`, `DEMON BALOR` → `balor`, `DEVIL PIT FIEND` → `pit_fiend`, `DEMON MARILITH` → `marilith`, `DWARF DUERGAR` → `duergar`, `ELF DROW` → `drow`, `GIANT HILL` → `hill_giant`, `DEVIL BEARDED BARBAZU` → `bearded_devil`, `DEMON VROCK` → `vrock`, `DEMON DRETCH` → `dretch`, `ARCHON LANTERN` → `lantern_archon`).
3. **Backfill `docs/dnd35e/corpus/compendium/monsters/**/*.md`:**
   - Backfill full canonical SRD 3.5e statblock Markdown (Size/Type, Hit Dice, Initiative, Speed, Armor Class, Base Attack/Grapple, Attack, Full Attack, Space/Reach, Special Attacks, Special Qualities, Saves, Abilities, Skills, Feats, Environment, Organization, Challenge Rating, Treasure, Alignment, Advancement, Level Adjustment) into:
     - **All matching existing Wave 222D stubs in-place** (including `Bison.md`, `Mule.md`, `Donkey.md`, `Pony.md`, `Camel.md`, `Wolf.md`, `DIRE WOLF.md`, `DIRE BEAR.md`, `Boar.md`, `DIRE BOAR.md`, `Badger.md`, `Wolverine.md`, `Owl.md`, `Hawk.md`, `Eagle.md`, `EAGLE GIANT.md`, `Rat Swarm.md`, `ANKHEG.md`, `BULETTE.md`, `GRIFFON.md`, `WYVERN.md`, `OWLBEAR.md`, `MANTICORE.md`, `TROLL.md`, `ETTIN.md`, `Hill Giant.md`, `KOBOLD.md`, `GOBLIN.md`, `HOBGOBLIN.md`, `BUGBEAR.md`, `ORC.md`, `GNOLL.md`, `LIZARDFOLK.md`, `TROGLODYTE.md`, `DWARF DUERGAR.md`, `Drow.md`, `GARGOYLE.md`, `MINOTAUR.md`, `OGRE.md`, `OGRE MAGE.md`, `MIND FLAYER.md`, `WIGHT.md`, `WRAITH.md`, `VAMPIRE SPAWN.md`, `MUMMY.md`, `MOHRG.md`, `NIGHTWALKER.md`, `GOLEM IRON.md`, `GOLEM STONE.md`, `GOLEM FLESH.md`, `GOLEM CLAY.md`, `DEMON BALOR.md`, `DEVIL PIT FIEND.md`, `DEMON MARILITH.md`, plus matching `DEVIL BEARDED BARBAZU.md` / `DEMON DRETCH.md` / `DEMON VROCK.md` / `ARCHON LANTERN.md` if present on disk).
     - **New accurate-CR `.md` files** for missing SRD Wave 222D animals: `under_1/War Pony.md`, `cr_1/Light Horse.md`, `cr_1/Heavy Horse.md`, `cr_1/Light Warhorse.md`, `cr_1/Riding Dog.md`, `cr_1/Monstrous Scorpion.md`, `cr_1/Monstrous Spider.md`, `cr_2/Heavy Warhorse.md`, `cr_2/Black Bear.md`, `cr_2/Constrictor Snake.md`, `cr_4/Brown Bear.md`, `under_1/Viper.md` (and any of the 4 mid-CR outsiders missing a `.md` file).
   - Run `bun scripts/audit-dnd35e-corpus.ts` and `bun scripts/validate-audit-catalogue.ts` to verify all backfilled monster entries now classify as `sourceQuality: 'complete'` with `0` validation errors!

---

### Step 6 — Cascading Test Fixes & Authentic Live-Pipeline Test Suite

1. **Update `tests/dnd35e/bestiary_benchmarks/bestiary_races_templates.test.ts:232`:**
   - Update `expect(Object.keys(subtypesRaw).length).toBe(20)` → `expect(Object.keys(subtypesRaw).length).toBe(21)` and add an assertion validating `getDnD35Subtype(mockSystemContent, 'swarm')`.
2. **Create `tests/dnd35e/m222d_bestiary_swarm_livestock.test.ts` (Authentic Live-Pipeline Suite):**
   - **Test 1 — Full Schema & Hydration Verification for All 37 New Races + 19 Repaired Races:** Loads real `dnd35e` system content via `loadCampaignData` / helper, hydrates every single new and repaired race via `hydrateRaceAsArchetype` + `hydrateArchetypeData` + live `spawnEntity`, asserts zero non-vocal/mindless races speak Common, verifies Wolf `50 ft` speed + scent/low-light vision, Riding Dog even adjustments + CR 1, and all 37 new races produce valid positive HP/AC/saves/attacks.
   - **Test 2 — Monster HD Advancement:** Exercises `advanceMonsterByHitDice` on newly authored advancing monsters (`brown_bear`, `boar`, `bulette`, `wyvern`, `monstrous_scorpion`, `mohrg`) verifying size step-up, natural armor, ability deltas, and CR scaling.
   - **Test 3 — Live Swarm Combat Mitigation, Auto-Hit, Distraction & Single-Target Spell Immunity:** Spawns a live `rat_swarm` actor and runs:
     - Live `executeDnD35eMeleeExchange` with a piercing/slashing weapon → **0.5x damage**, vs bludgeoning weapon → **1.0x damage**, and confirms **critical hit immunity**;
     - Live `resolveDnD35eRangedAttack` with a piercing arrow (`0.5x`) vs a bludgeoning sling (`1.0x`);
     - Live `executeDnD35eSpellCast` with an AoE spell (`fireball`, `delivery:area`) → **1.5x damage**, vs a single-target spell (`magic_missile` / `disintegrate`) → **blocked by `ImmuneToSingleTargetSpells`**;
     - Live `rat_swarm` melee attack (`autoHit: true`) automatically hits even a high-AC target and triggers Distraction (`nauseated` condition on failed Fort DC 12) + Filth Fever (`disease`).
   - **Test 4 — Race-Hydrated Livestock Husbandry, Tag-Gated Yields & Reproduction (`ovine`/`caprine`/`porcine`/`bovine`):**
     - Spawns `cow` (female adult vs male bull vs juvenile calf), `sheep` (adult vs juvenile lamb), `goat` (female adult vs male), `pig`, and `chicken` (female adult vs male rooster) through live `spawnEntity` + `dnd35e_spawn_hydrator`;
     - Verifies `resolveActorHusbandryProfile` resolves from `race.defaultHusbandryProfile` via `RulesetContract`;
     - Verifies adult female `cow` & `goat` expose `milk` and produce `fresh_milk`, while male bull & juvenile calf do **not** expose `milk` and do **not** accumulate ready `milk` during `applyPastureHusbandryCatchUp`;
     - Verifies adult `sheep` exposes `shear` → `raw_wool`, adult female `chicken` exposes `collect_egg` → `barn_egg`;
     - Exercises live `resolveReproductionAttempt` for `ovine_lamb`, `caprine_kid`, `porcine_litter`, and `horse_foal`.
   - **Test 5 — Corpus `source_inventory.ts` Classification & Backfilled Monster Verification:** Runs `extractMonsterEntries` / `classifyBaseDocumentQuality` directly on real backfilled `compendium/monsters/` `.md` files (e.g., `Wolf.md`, `Rat Swarm.md`, `Light Horse.md`, `Brown Bear.md`, `LIZARDFOLK.md`, `NIGHTWALKER.md`) confirming `sourceQuality === 'complete'` while unbackfilled stubs remain `'stub'`.

---

### Step 7 — Verification, SSOT & Docs Sync (Phase 4)
- Run `./verify.sh` across all 8 stages (`tsc`, `format`, `lint`, `lint:arch`, `lint:deadcode`, `bun test`, `build`, `scripts/run-validator.ts`).
- Run `bun scripts/audit-dnd35e-corpus.ts` & `bun scripts/validate-audit-catalogue.ts`.
- Sync `docs/ssot/ssot_*.json` + regenerate `docs/SSOT_*.md` via `bun scripts/map-codebase.ts` if any `.ts` files/exports shifted.
- Mark Wave 222D `[x]` in `docs/MILESTONES.md` with exact verified counts.

---

## 5. Cascading Effects & Architectural Dependency Check

- **Downward Dependencies (`lint:arch`):**
  - `src/types/campaign/settlement.ts` & `vocabularies.ts` → Zod/editor metadata only (no downward violation).
  - `src/types/ruleset.types.ts` → imports `HusbandryProfile` from `./campaign/settlement.ts` (type-only inside `src/types/`, zero cycle).
  - `src/systems/labor/pasture.system.ts` → imports `getActiveRuleset` (`../../rulesets/registry.ts`) and `collectActiveLifeStageEffects` (`../lifecycle/age_stage.system.ts`) — same pattern already used by `reproduction.system.ts:15,40` and `gestation_egg.system.ts:25,44`.
  - `src/rulesets/dnd35e/lifecycle_resolver.ts` → already imports from `srd_registry.ts` and `types/ruleset.types.ts`.
- **Save-Schema Backward Compatibility:** 100% additive optional fields across `HusbandryYield`, `HusbandryVerbDefinition`, `DnD35IncomingDamageMultiplier`, `NaturalWeaponDescriptor`, and `OnHitRiderDescriptor` — existing saves deserialize cleanly with zero migration needed.
- **Validator Parity:** `scripts/run-validator.ts` validates all new races, `subtypes/swarm.json`, promoted items, `stage_tables.json`, `species_compatibility.json`, and `default` campaign entities across both `default` and `dnd35e-crypt`.

---

## 6. Task-Specific Planning Considerations *(Self-Extending)*

1. **Off-Screen Catch-Up Parity for Tag-Gated Yields:** `applyPastureHusbandryCatchUp` (`pasture.system.ts:601`) MUST evaluate `matchesHusbandryTagPredicates` before setting `nextReady[yieldDef.verb] = true` or abstracting surplus to settlement treasury—otherwise a male bull or juvenile calf would silently generate milk revenue while the player is in another area! Resolved explicitly in Step 1A.
2. **Swarm `autoHit` Semantics vs. Concealment / DR / Riders:** In D&D 3.5e, swarm damage hits automatically with no attack roll and cannot score a critical hit, **but** still passes through `mitigateIncomingDamage` (so DR applies to a rat swarm's physical swarm damage!) and triggers `OnHitRiderDescriptor`s (Distraction `nauseated` + Filth Fever `disease`). Implementing `autoHit` in `combat_exchange_roll_phase.ts` directly preserves the entire downstream damage-queue and rider pipeline without duplicating a single line.
3. **Single-Target Spell Immunity vs. Self-Buffs & AoE:** Checking `spell.aoeShape === 'single' && spell.aoeRadiusFt <= 0 && targetId !== casterId` in `spell_cast_resolver.ts` ensures single-target offensive spells (*Disintegrate*, *Magic Missile*, *Hold Monster*) are blocked by `DND35E_RULE_KEY.ImmuneToSingleTargetSpells`, while AoE spells (*Fireball*, *Burning Hands*) pass through and receive `1.5x` via `delivery:area`.
4. **Existing Homestead Tests & `default/entities.json` Livestock:** Binding `dairy_cow`, `wool_sheep`, and `barn_chicken` in `default/entities.json` to `raceId` + `lifeCycle` MUST specify deterministic `initialStageId: "adult"` and `genderId: "female"` on `dairy_cow` and `barn_chicken` so `tests/economy/homestead_farming_livestock.test.ts` and `tests/social/lifecycle_reproduction_taming.test.ts` remain 100% deterministic.
5. **SLA Spell ID Validation on New High-CR Monsters:** Before authoring `ogre_mage`, `nightwalker`, `dretch`, `lantern_archon`, and `vrock`, grep `public/data/rulesets/dnd35e/spells/` for every referenced SLA `spellId` so zero dangling spell references break `run-validator.ts`.
6. **Race ID vs. Clade Tag Symmetry in Reproduction Matching:** Once `dairy_cow`, `wool_sheep`, `barn_chicken`, and horses bind concrete `raceId`s (`cow`, `sheep`, `chicken`, `light_horse`), `resolveActorDnD35eSpeciesKey` returns `raceId` while the actor carries `species:bovine`/`species:ovine`/`species:poultry`/`species:equine` tags. The 1-line check in `matchesSpeciesPattern` (`reproduction.system.ts:191`) ensures both race-specific rules (`human`, `elf`, `cow`) and clade rules (`bovine`, `equine`, `poultry`) match cleanly without duplicating `species_compatibility.json` rows.
