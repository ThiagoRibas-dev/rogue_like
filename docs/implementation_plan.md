# Phase 2 Implementation Plan — Milestone 222: Tier-3 Parity Remediation, Exhaustive Content Intake & SRD Bestiary

> **Status:** Phase 2 Implementation Plan Ready for Approval (Baseline commit: `7aff862c6`, `9,473 / 9,473` complete / `0` pending, `0 / 153` open Cartridge gaps, `0 / 118` open Console gaps).  
> **Confirmed Phase 1 Decisions:** `Q1` (5+ sub-waves), `Q2` (Option B — exhaustive intake of all `406` `authorable-now` entries broken into sub-waves), `Q3` (Option B — Tier-3 Bestiary/Livestock + canonical SRD backfill into matching `docs/dnd35e/corpus/compendium/monsters/**/*.md` stubs), `Q4` (Tier-1 Console + Tier-2 Cartridge primitives where warranted), `Q5` (verify & promote the `12` `declared-only` races).

## Phase 2 Checklist (`AGENTS.md`)

- [x] **Re-Evaluate Generalizations Against Concrete Design (§2):** Validated concrete interfaces, Zod schemas, reuse contracts, and explicit non-goals across all 5 Tier-1/Tier-2 primitives (`executeDowntimeActivity`, `DEFAULT_CONDITION_FLAGS` / `DnD35ConditionId` parity, `incomingDamageMultipliers`, `stageTableId`/`defaultHusbandryProfile` hydration + non-vocal animal language fix, and `living_world_skill_checks.ts`).
- [x] **SPOC & Reuse Table (§3):** Scheduled all canonical SPOC creations/extensions as Step 1 of Wave 222A with zero parallel pipelines and explicit legacy/default evictions.
- [x] **Declarative Purity & Canonical Schema Audit (§4):** Confirmed zero content-ID branches and verified that every behavior passes the **"New Content Mod" Litmus Test**.
- [x] **Cascading Effects & Dependency Check (§5):** Verified downward dependency rules (`lint:arch`), SSOT parity (`ssot_console.json`, `ssot_dnd35e.json`), `system_content_files.ts` / `system_content_*_ids.ts` `<300L` modularity, `run-validator.ts` parity, and `validate-audit-catalogue.ts` freshness + `0 pending` gates.
- [x] **Authentic Live-Pipeline Test Strategy (§7):** Module-cached `DnD35SystemContent` once per file, testing through `executeDnD35eSpellCast`, `manifestDnD35ePower`, `applyCharacterCreationToPlayer`, `applyLevelUpToActor`, `onDnD35eEntitySpawned`, `mitigateIncomingDamage`, and `executeDowntimeActivity`.
- [x] **Task-Specific Planning Considerations *(Self-Extending)* (§8):** Resolved 5 concrete implementation edge cases (`exactOptionalPropertyTypes` spreads, `DnD35ConditionId` switch exhaustiveness, `system_content_*_ids.ts` `<300L` splits, `source_inventory.ts` monster stub classifier upgrade for Q3 Option B, and the 0 verified-deities guardrail).

---

## 1. Master Sub-Wave Architecture (`222A` → `222E`)

Each sub-wave executes sequentially, ends with focused live-pipeline tests + `run-validator.ts` + `tsc --noEmit` + `lint` + `lint:arch`, and leaves a clean, verifiable increment:

| Sub-Wave | Scope | Deliverables | Primary Readiness Targets |
| :--- | :--- | :--- | :--- |
| **`222A`** | **Tier-1 / Tier-2 Q4 Primitives + Task 222.1 (`declared-only` Spells & Psionics)** | Step 1: 5 Tier-1/Tier-2 primitives (`executeDowntimeActivity`, `DEFAULT_CONDITION_FLAGS` + `DnD35ConditionId` 14-condition parity, `incomingDamageMultipliers`, Race lifecycle/husbandry + non-vocal language guard, `living_world_skill_checks.ts`).<br/>Step 2: Remediate & live-test **`219` `declared-only` spells** (`air_walk.json` effect fix + 39 clause/domain/range/targeting discrepancies) & **`10` `declared-only` psionic powers**. | `219` spells + `10` psionics (`declared-only` → `verified-implemented`) |
| **`222B`** | **Task 222.2 (`declared-only` Non-Magic) + `90` Already-Shipped M220–M221C Artifacts** | Audit, remediate clause/wiring gaps, and live-test **`103` `declared-only` feats**, **`20` items** (14 items + 6 enhancements), **`12` classes**, **`12` races** (per Q5), **`14` rules** (incl. fixing `decipher_script.json` DC 25/30), **`90` already-shipped M220–M221C artifacts** still sitting in `cartridge-primitive-missing` (`75` feats, `7` psionics, `3` classes, `3` spells, `2` items), and **`2` shipped `authorable-now` feats** (`sacredvow`, `rapidshot`). *(`19` `declared-only` deities remain below `verified-implemented`.)* | `161` `declared-only` + `90` shipped `missing` + `2` shipped `authorable-now` → `verified-implemented` |
| **`222C-1`** | **Task 222.3 Part 1 — Exhaustive `authorable-now` Spells (`175`) & Psionics (`19`)** | Author modular Tier-3 JSONs + register IDs + add batched live `executeDnD35eSpellCast` / `manifestDnD35ePower` test suites for all **`175` `authorable-now` spells** and **`19` `authorable-now` psionic powers**. | `194` `authorable-now` → `verified-implemented` |
| **`222C-2`** | **Task 222.3 Part 2 — Exhaustive `authorable-now` Feats (`105`) & Items (`63`)** | Author Tier-3 JSONs + register IDs + add batched live creation/equip/combat/casting test suites for all remaining **`105` `authorable-now` feats** and **`63` `authorable-now` items**. | `168` `authorable-now` → `verified-implemented` |
| **`222C-3`** | **Task 222.3 Part 3 — Exhaustive `authorable-now` Classes (`22`) & Rules (`2`)** | Author Tier-3 JSONs + register IDs + chronological `applyLevelUpToActor` / substitution variant tests for all **`22` `authorable-now` classes** (inc. *ToB* `warblade`/`swordsage`, *Incarnum* `incarnate`/`soulborn`, *Core/Comp* `archivist`/`beguiler`/`duskblade`/`favoredsoul`/`warmage` + 13 PrCs) & **`2` rules** (`unearthedelementalvariants`, `unearthedenvironmentalvariants`). *(`18` `authorable-now` deities stay available for M223 pantheons.)* | `24` `authorable-now` → `verified-implemented` |
| **`222D`** | **Task 222.4 — SRD Bestiary, Domestic Livestock, Mounts, Swarm & Compendium Backfill (Q3 Option B)** | Fix drifted `wolf.json`, `riding_dog.json`, and animal `automaticLanguages`; author `~38` missing SRD `races/*.json` (14 livestock/mounts, 12 predators/swarm, ~12 archetypes), `subtypes/swarm.json`, `ovine`/`caprine`/`porcine` in `stage_tables.json` & `species_compatibility.json`, **AND** upgrade `source_inventory.ts` + backfill full SRD statblock markdown into matching `docs/dnd35e/corpus/compendium/monsters/**/*.md` stubs with live hydration/combat tests. | `~40–50` `monsters` (`source-blocked` → `verified-implemented`) + livestock/pasture parity |
| **`222E`** | **Task 222.5 — Full Corpus Re-Audit & Final Verification** | Run `recompute-primitive-fingerprints.ts` → `refreshCompletedRowLineage()` → `audit-dnd35e-corpus.ts` → curated `lane_patch.ts` promotions → `validate-audit-catalogue.ts` (`0 pending`, `0` errors) → sync `VALIDATION.md`, `REVERSE_GAPS.md`, `RULES_AND_PRIMITIVES.md`, `MILESTONES.md`, `ARCHITECTURE.md`, `DECISIONS.md`, `SSOT_*.md` → full 8-stage verification (`./verify.sh` + `--timeout 15000`). | Deterministic ledger promotion & `0` parity errors |

---

## 2. Concrete Primitive Designs & Reuse Contracts (Q4)

### Primitive 1 *(NEW Tier-1 Console SPOC)*: `executeDowntimeActivity` (`src/systems/downtime_activity.system.ts`)

Unifies multi-minute/hour/week living-world downtime tasks (crafting/working a profession, foraging, gathering rumors/intel, forging/deciphering documents, petty sleight-of-hand crimes) atop existing Console primitives without duplicating time/money/hunger/knowledge updates across D&D verbs:

```typescript
// src/systems/downtime_activity.system.ts
import { addComponent, getComponent } from '../core/ecs/ecs_core.ts';
import { addEntityCurrency } from './currency.system.ts';
import { applySatiationGain } from './hunger.system.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import { advanceWorldTimeBulk } from './world_time_skip.ts';
import { recordCrimeBounty, type RecordCrimeBountyInput } from './crime.system.ts';
import { ComponentType, type MemoryComponent } from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';

export interface DowntimeKnowledgeGrant {
  readonly id: string;
  readonly type: 'rumor' | 'location' | 'weakness' | 'secret';
  readonly description: string;
  readonly tags: ReadonlyArray<string>;
}

export interface DowntimeActivitySpec {
  readonly actorId: EntityId;
  readonly turnsElapsed: number;
  readonly currencyDeltaBaseUnits?: number | undefined;
  readonly satiationDelta?: number | undefined;
  readonly satiationCapMultiplier?: number | undefined;
  readonly grantKnowledge?: DowntimeKnowledgeGrant | undefined;
  readonly crimeOffense?: RecordCrimeBountyInput | undefined;
  readonly logMessage?: string | undefined;
  readonly playerId?: EntityId | undefined;
}

export interface DowntimeActivityResult {
  readonly state: GameState;
  readonly succeeded: boolean;
  readonly turnsAdvanced: number;
  readonly interruptedReason?: string | undefined;
  readonly newCurrencyBalance?: number | undefined;
  readonly bountyRecorded: boolean;
}
```

- **Reuse Contract:** Validates affordability first if `currencyDeltaBaseUnits < 0` via `addEntityCurrency` (failing cleanly before advancing world time); advances world time via `advanceWorldTimeBulk`; applies optional `applySatiationGain`, `MemoryComponent.knowledge` grant, `recordCrimeBounty`, and chronicle message.
- **Explicit Non-Goals:** Contains **zero** D&D DC math, dice expressions, GP conversion multipliers, or skill names—all ruleset tables live in Tier-2 `living_world_skill_checks.ts`.

### Primitive 2 *(EXTENDED Tier-1 + Tier-2 + Tier-3)*: Condition Flags & SRD `DnD35ConditionId` Parity

1. **Tier-1 Console (`src/types/campaign/vocabularies.ts` & `src/systems/status/status_condition_semantics.ts`):**
   - Extend `ConditionFlagDefinitionSchema` with optional `causesForcedFlee?: boolean` and `grantsInvisibility?: boolean` (default omitted/`false`).
   - Add `causesForcedFlee: boolean` and `grantsInvisibility: boolean` to `ResolvedActorConditionSemantics`.
   - Register `'invisible'`, `'cowering'`, `'forced_flee'`, and `'knocked_down'` in `DEFAULT_CONDITION_FLAGS`.
2. **Tier-2 Cartridge (`src/rulesets/dnd35e/types/dnd35e.types.ts:163`):**
   - Extend `DnD35ConditionId` with all 14 missing SRD condition IDs identified by `rules:conditions`:
     `'ability_damaged' | 'ability_drained' | 'blown_away' | 'checked' | 'cowering' | 'dead' | 'disabled' | 'dying' | 'energy_drained' | 'incorporeal' | 'invisible' | 'knocked_down' | 'stable' | 'turned'`.
3. **Tier-3 System Content (`public/data/rulesets/dnd35e/conditions/*.json`):**
   - Author the 14 missing declarative condition JSONs with canonical SRD modifiers, `flags`, and `escalationGroup`/`escalationOrder` chains (e.g., `cowering` / `panicked`, `disabled` / `dying` / `dead`), registering each in `system_content_files.ts`.
   - *Explicit Non-Goal:* `rules:conditions` also cites `condition-modifier-dag-integration` — note M221B already implemented `buildConditionStatModifiers` / `collectConditionRuleOverrides` into `dag_resolver.ts` (`cartridge:condition-modifier-dag-integration` closed in M221B).

### Primitive 3 *(EXTENDED Tier-2 Generic Mitigation)*: Tag-Scoped `incomingDamageMultipliers`

Instead of hardcoding swarm or special-material checks in `damage_vitality.ts` (`mitigateIncomingDamage`), add a reusable declarative multiplier rule on `DnD35SubtypeDefinitionSchema` (`creature_system.types.ts:467`), `DnD35RaceDefinitionSchema`, and `DnD35EntityData` (`dnd35e.types.ts`):

```typescript
// src/rulesets/dnd35e/types/system/effect_system.types.ts (shared schema)
export const DnD35IncomingDamageMultiplierSchema = z.object({
  effectTagsAny: z.array(z.string().min(1)).min(1),
  multiplier: z.number().min(0).max(5)
});
export type DnD35IncomingDamageMultiplier = z.infer<typeof DnD35IncomingDamageMultiplierSchema>;
```

- Evaluated generically inside `mitigateIncomingDamage` right after Immunity/Vulnerability: if any rule's `effectTagsAny` intersects `options.attackBypassTags` (plus caller-supplied delivery/AoE tags like `'aoe'`, `'weapon'`, `'melee'`), multiply via `dndFloor(amount * rule.multiplier)` (with `0` yielding immunity + `suppressSecondaryInjuryRiders: true`).
- **Payoff (`subtypes/swarm.json`):** A Tiny swarm authors `{ effectTagsAny: ['weapon'], multiplier: 0.5 }` + `{ effectTagsAny: ['aoe'], multiplier: 1.5 }` and any custom swarm subtype works purely in JSON with zero TypeScript swarm checks.

### Primitive 4 *(EXTENDED Tier-2 Hydrator Bridge)*: Race `stageTableId`, `defaultHusbandryProfile`, & Non-Vocal Animal Language Guard

- Extend `DnD35RaceDefinitionSchema` (`creature_system.types.ts:306`) with two optional fields reusing existing Tier-1 schemas (`src/types/campaign/settlement.ts:102`):
  - `stageTableId: z.string().min(1).optional()`
  - `defaultHusbandryProfile: HusbandryProfileSchema.optional()`
- Update `onDnD35eEntitySpawned` (`dnd35e_spawn_hydrator.ts:154`):
  - Prefer `resolvedRace?.stageTableId` before `(isExternalRhdTier ? 'dragon_external' : dndData.raceId)` when attaching `ComponentType.LifeCycle`.
  - If `getComponent(nextState, entityId, ComponentType.Husbandry) === undefined`, resolve `template.husbandryProfile ?? resolvedRace?.defaultHusbandryProfile` and attach `ComponentType.Husbandry` (so spawned `cow`, `sheep`, `goat`, `pig`, `chicken` actors are immediately pasture/yield-ready for M223).
- Fix `automaticLanguages` schema default pollution (`creature_system.types.ts:380`): change `.default(['common'])` to `.optional()` (returning `[]` when omitted for creature types where `nonVocalEvenWhenIntelligent || !hasIntelligenceScore`, while keeping `['common']` fallback for humanoid/playable races or preserving explicitly authored `race.automaticLanguages`), and audit/fix existing animal JSONs (`wolf`, `riding_dog`, `badger`, `rat`, `viper`, etc.).

### Primitive 5 *(NEW Tier-2 Cartridge SPOC)*: `src/rulesets/dnd35e/skills/living_world_skill_checks.ts`

Houses pure SRD resolvers for the 6 missing living-world skill pages, wired into `resolveDnD35eSkillVerb` (`skill_verbs.ts`) + `executeDowntimeActivity` (`downtime_activity.system.ts`):
- `resolveDecipherScriptCheck` (PHB DC 25 standard / DC 30 exotic; fixes `public/data/rulesets/dnd35e/skills/decipher_script.json` DC 20 → DC 25/30)
- `resolveForgeryCheck` (`1d4 × 10` min duration, secret check DC vs. opposed examiner Forgery check)
- `resolveGatherInformationCheck` (`1d4 + 1` hours, `1d10` gp cost, DC 10/15/20/25/30 tiers + `KnowledgeItem` rumor grant via `executeDowntimeActivity`)
- `resolveProfessionWorkWeek` (7 days downtime, `Math.floor(checkTotal / 2)` gp earned converted to base currency via `currency.ts` + `executeDowntimeActivity`)
- `resolveSleightOfHandCheck` (DC 20 pickpocket/palm opposed by Spot, optional witness `recordCrimeBounty` hook via `executeDowntimeActivity`)
- `resolveSurvivalForageOrTrack` (DC 10 normal / +5 inhospitable / +10 barren, `1 + floor((check - dc) / 2)` daily rations + satiation via `executeDowntimeActivity`, plus Track DC check).

---

## 3. SPOC & Reuse Table

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| :--- | :--- | :--- | :--- |
| Multi-turn downtime time + gold + satiation + knowledge + bounty | **Create** `executeDowntimeActivity` (`src/systems/downtime_activity.system.ts`) | `living_world_skill_checks.ts`, `skill_verbs.ts`, M223 downtime actions | Ad-hoc calls to `advanceWorldTimeBulk` + `addEntityCurrency` + `applySatiationGain` per skill |
| Condition flags & SRD 39-condition parity | **Extend** `DEFAULT_CONDITION_FLAGS` (`status_condition_semantics.ts`) + `DnD35ConditionId` (`dnd35e.types.ts`) | `condition_registry.ts`, `status_apply.ts`, UI status badges, `conditions/*.json` | Hardcoded string checks for `'invisible'`, `'cowering'`, `'dying'` |
| Tag-scoped damage multipliers (Swarm & future subtypes) | **Extend** `mitigateIncomingDamage` (`damage_vitality.ts`) via `incomingDamageMultipliers` | `dnd35e_combat_adapter.ts`, `spell_cast_effects.ts`, `subtypes/swarm.json` | Bespoke `if (subtypes.includes('swarm'))` branches |
| Race-to-actor LifeCycle, Husbandry & non-vocal language rules | **Extend** `onDnD35eEntitySpawned` (`dnd35e_spawn_hydrator.ts`) + `races.ts` | Creature spawn hydration & M223 livestock/pasture spawns | Copy-pasting `husbandryProfile` into every livestock entity template |
| 6 missing SRD living-world skill checks | **Create** `living_world_skill_checks.ts` wired into `resolveDnD35eSkillVerb` (`skill_verbs.ts`) | Active skill verbs, dialogue/downtime triggers | Inline DCs in tests or UI components |
| Spell / Psionic / Feat / Class / Item remediation & intake | **Reuse** `executeDnD35eSpellCast`, `manifestDnD35ePower`, `applyCharacterCreationToPlayer`, `applyLevelUpToActor`, `system_content_files.ts` | All Waves `222A`–`222D` | Synthetic `DnD35EntityData` test shortcuts |
| Corpus audit promotion (`222E`) | **Extend** `source_inventory.ts` (Q3 Option B monster quality check) + **Reuse** `refreshCompletedRowLineage()`, `audit-dnd35e-corpus.ts`, `lane_patch.ts`, `validate-audit-catalogue.ts` | Wave `222E` full ledger sync | Manual JSONL edits bypassing `validate-audit-catalogue.ts` |

---

## 4. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| :--- | :--- | :--- | :--- |
| Swarm damage reductions & AoE vulnerabilities | `if (subtypes.includes('swarm'))` in `damage_vitality.ts` | `incomingDamageMultipliers` on `DnD35SubtypeDefinitionSchema` (`subtypes/swarm.json`) + `mitigateIncomingDamage` | **Yes** — any new subtype authors multipliers in JSON |
| Livestock growth & pasture produce on SRD animals | Hardcoding `cow`/`sheep` species IDs in `dnd35e_spawn_hydrator.ts` | Optional `stageTableId` + `defaultHusbandryProfile` on `DnD35RaceDefinitionSchema` (`races/*.json`) | **Yes** — modded farm/mount races inherit lifecycle & yields automatically |
| Non-speaking animals lacking Common | `if (race.id === 'wolf') languages = []` | Omit `'common'` default when `creatureType.nonVocalEvenWhenIntelligent || !hasIntelligenceScore` + explicit `automaticLanguages: []` on animals | **Yes** — derives strictly from `creature_types/*.json` |
| Invisible / Cowering / Knocked-Down condition semantics | Hardcoded UI/AI `statusIds` checks | `ConditionFlagDefinitionSchema` (`grantsInvisibility`, `causesForcedFlee`) + `conditions/*.json` | **Yes** — new campaign conditions reuse identical flags |
| All `~600+` spells, powers, feats, items, classes, races, monsters | Per-ID branches in `spell_cast_resolver.ts` / `builder` | Pure Zod-validated Tier-3 JSON files registered in `system_content_files.ts` & `*_ids.ts` | **Yes** — 0 content-ID branches added |

---

## 5. Cascading Effects & Dependency Check

- **Downward Dependencies (`lint:arch`):**
  - `downtime_activity.system.ts` lives in `src/systems/` and imports only `core/`, sibling `systems/`, and `types/` (never `rulesets/`).
  - `living_world_skill_checks.ts` lives in `src/rulesets/dnd35e/skills/` and calls `executeDowntimeActivity` downward into `src/systems/`.
  - No circular dependencies introduced.
- **Registry & Disk Parity (`run-validator.ts`):** Every added JSON file under `public/data/rulesets/dnd35e/{spells,psionic_powers,feats,items,classes,races,subtypes,conditions}/` must be registered in `src/rulesets/dnd35e/system_content_files.ts` and `system_content_{feat,item,spell}_ids.ts`. Notice `system_content_spell_ids.ts` & `system_content_feat_ids.ts` will grow substantially in `222C-1` and `222C-2` — we will keep each file `< 300` lines by splitting into cohesive sub-arrays if any file approaches 280 lines.
- **SSOT Sync (`docs/ssot/`):** Register new `.ts` files (`downtime_activity.system.ts`, `living_world_skill_checks.ts`, split ID arrays) in `docs/ssot/ssot_console.json` & `docs/ssot/ssot_dnd35e.json` and run `bun scripts/map-codebase.ts`.
- **Stage Tables & Campaign Compatibility:** Adding `ovine`, `caprine`, and `porcine` lifecycle/crossbreeding entries to `public/data/rulesets/dnd35e/stage_tables.json` & `species_compatibility.json` (plus `public/data/campaigns/default/` showcase alignment if applicable) checked via `run-validator.ts`.
- **Exhaustive `DnD35ConditionId` Audit:** Adding 14 IDs to `DnD35ConditionId` requires updating any `switch (condId)` ending in `assertNever` so `tsc --noEmit` stays at 0 errors.

---

## 6. Detailed Implementation Breakdown by Sub-Wave

### Wave `222A` — Step 1: Tier-1 / Tier-2 Q4 Primitives + Step 2: `declared-only` Spells (`219`) & Psionic Powers (`10`)

1. **Step 1A — Create Tier-1 Console SPOC `src/systems/downtime_activity.system.ts`:**
   - Implement `executeDowntimeActivity(state, spec)` with conditional spreads (`exactOptionalPropertyTypes`), currency check before time skip, `advanceWorldTimeBulk`, `applySatiationGain`, `MemoryComponent.knowledge`, and optional `recordCrimeBounty`.
   - Register in `docs/ssot/ssot_console.json`.
2. **Step 1B — Extend Tier-1 Condition Flags & Tier-2 `DnD35ConditionId` + `14` Condition JSONs:**
   - Edit `src/types/campaign/vocabularies.ts` & `src/systems/status/status_condition_semantics.ts` (`causesForcedFlee`, `grantsInvisibility`, `DEFAULT_CONDITION_FLAGS` entries).
   - Edit `src/rulesets/dnd35e/types/dnd35e.types.ts` adding the 14 missing SRD condition IDs and grep/update any exhaustive `switch` checks.
   - Author the 14 `public/data/rulesets/dnd35e/conditions/<id>.json` files and register in `system_content_files.ts`.
3. **Step 1C — Extend `damage_vitality.ts` (`incomingDamageMultipliers`), `creature_system.types.ts` (`stageTableId`, `defaultHusbandryProfile`, `automaticLanguages` optional), & `dnd35e_spawn_hydrator.ts` / `races.ts`:**
   - Wire `incomingDamageMultipliers` in `effect_system.types.ts`, `creature_system.types.ts`, `dnd35e.types.ts`, `races.ts` (aggregating subtype + race multipliers), and `damage_vitality.ts` (`mitigateIncomingDamage`).
   - Wire `stageTableId`, `defaultHusbandryProfile`, and non-vocal language filtering in `dnd35e_spawn_hydrator.ts` & `races.ts`.
4. **Step 1D — Create `src/rulesets/dnd35e/skills/living_world_skill_checks.ts` + wire into `skill_verbs.ts` + fix `decipher_script.json`:**
   - Implement the 6 living-world skill checks and register in `docs/ssot/ssot_dnd35e.json`.
5. **Step 2 — Remediate & Live-Test `219` `declared-only` Spells + `10` `declared-only` Psionic Powers:**
   - Inspect all `39` spell discrepancies & `air_walk.json` (plus `9` psionic discrepancies from `spells.jsonl` / `psionics.jsonl` evidence), fix every discrepant `.json` field (e.g., `air_walk` walk-on-air movement/trait bundle + `effectUnits`, *Mass Cure* domain lists & selective targeting, range/duration/save/SR alignment, psionic augmentation scaling on the 10 `declared-only` powers).
   - Write batched live-pipeline tests (`tests/dnd35e/magic/m222_declared_spells_*.test.ts` and `m222_declared_psionics.test.ts`) verifying every single one of the `219` spells via `executeDnD35eSpellCast` and all `10` powers via `manifestDnD35ePower` (plus live Q4 primitive tests!).

### Wave `222B` — Task 222.2 (`declared-only` Non-Magic) + `90` Already-Shipped M220–M221C Artifacts
- Inspect all remaining `declared-only` entries in `feats.jsonl` (`103`), `items.jsonl` (`20`), `classes.jsonl` (`12`), `races.jsonl` (`12`), `rules.jsonl` (`14`), plus the `90` already-shipped artifacts sitting in `cartridge-primitive-missing` (`75` feats, `7` psionics, `3` classes [`binder`, `shadowcaster`, `truenamer`], `3` spells [`animate_city`, `detect_taint`, `wish`], `2` items [`elixir_of_fire_breath`, `robe_of_scintillating_colors`]) and `2` shipped `authorable-now` feats (`sacredvow`, `rapidshot`).
- Remediate all audited JSON discrepancies (e.g., `33` feat discrepancies, `12` race trait checks per Q5, class progression/feature checks across the 12 classes, item enhancement & equipped modifier checks across the 20 items).
- Write batched live-pipeline tests (`tests/dnd35e/m222b_declared_feats_items.test.ts`, `m222b_declared_classes_races_rules.test.ts`, `m222b_shipped_m220_m221c_parity.test.ts`) exercising creation, level-up, equipment, skill checks (`living_world_skill_checks.ts`), and conditions (`rules:conditions`).

### Waves `222C-1`, `222C-2`, & `222C-3` — Task 222.3 Exhaustive `406` `authorable-now` Intake (Q2 Option B)
- **`222C-1`:** Author all `175` `authorable-now` spells + `19` `authorable-now` psionic powers → register in `system_content_spell_ids_*.ts` (`<300L`) & `system_content_files.ts` → batched live casting/manifestation tests (`tests/dnd35e/magic/m222c_authorable_spells_*.test.ts`, `m222c_authorable_psionics.test.ts`).
- **`222C-2`:** Author all `105` remaining `authorable-now` feats + `63` `authorable-now` items → register IDs → batched live creation/equip/combat/activation tests.
- **`222C-3`:** Author all `22` `authorable-now` classes (*ToB* `warblade`/`swordsage`, *Incarnum* `incarnate`/`soulborn`, *Comp/UA* `archivist`/`beguiler`/`duskblade`/`favoredsoul`/`warmage` + 13 prestige/base classes) + `2` `authorable-now` rules (`unearthedelementalvariants`, `unearthedenvironmentalvariants`) → chronological `applyLevelUpToActor` tests. *(`18` `authorable-now` deities remain un-promoted per the 0-verified-deities guardrail.)*

### Wave `222D` — Task 222.4 SRD Bestiary, Livestock, Mounts, Swarm & Compendium Backfill (Q3 Option B)
- Repair drifted existing animals (`wolf.json` 50 ft + Scent + Trip rider, `riding_dog.json`, and strip spurious `common` from non-speaking animals).
- Author `subtypes/swarm.json` (using `incomingDamageMultipliers`, immunities, distraction trait bundle), `ovine`/`caprine`/`porcine` entries in `stage_tables.json` & `species_compatibility.json`, and all `~38` missing SRD `races/*.json`:
  - **Livestock & Mounts (14):** `cow`, `sheep`, `goat`, `pig`, `chicken`, `mule`, `donkey`, `light_horse`, `heavy_horse`, `light_warhorse`, `heavy_warhorse`, `pony`, `war_pony`, `camel` (with `stageTableId` + `defaultHusbandryProfile` where applicable).
  - **Wilderness Predators & Ecology (12):** `rat_swarm`, `brown_bear`, `boar`, `dire_boar`, `wolverine`, `giant_eagle`, `constrictor_snake`, `monstrous_scorpion`, `ankheg`, `bulette`, `griffon`, `wyvern` (explicit `advancementByHd`, `senses`, `cr`, `naturalWeapons`).
  - **Cultural & Dungeon Archetypes (~12):** `lizardfolk`, `troglodyte`, `ogre_mage`, `vampire_spawn`, `mohrg`, `nightwalker`, plus mid-CR planar outsiders (`lantern_archon`, `hound_archon`, `imp`, `quasit`, `bearded_devil`, `vrock`).
- **Compendium Monster Backfill (Q3 Option B):** Update `scripts/audit-dnd35e-corpus/source_inventory.ts` (`extractMonsterEntries` & `classifyBaseDocumentQuality` `case 'monsters':`) so monster pages with complete canonical SRD statblock headers (`## Stat Block` + Hit Dice + Armor Class + Abilities) classify as `'complete'` instead of hardcoded `'stub'`, and backfill full SRD statblocks into the `~40–50` matching `docs/dnd35e/corpus/compendium/monsters/**/*.md` files! Verify all via live `onDnD35eEntitySpawned`, `advanceMonsterByHitDice`, combat, swarm mitigation, and husbandry tests.

### Wave `222E` — Task 222.5 Re-Audit, Readiness Promotion & 8-Stage Verification
- Check `recompute-primitive-fingerprints.ts` + refresh `refreshCompletedRowLineage()` **before** running `audit-dnd35e-corpus.ts`.
- Run curated `lane_patch.ts` promotions across verified `declared-only`, `authorable-now`, `90` newly shipped `cartridge-primitive-missing`, and `~40–50` backfilled `monsters` entries (never promoting `deities:*` to `verified-implemented`).
- Run `bun run scripts/validate-audit-catalogue.ts` (expecting `0` errors, `9,473` complete / `0` pending) and sync `VALIDATION.md`, `REVERSE_GAPS.md`, `RULES_AND_PRIMITIVES.md`, `MILESTONES.md`, `ARCHITECTURE.md`, `DECISIONS.md`, and `SSOT_*.md`.
- Run all 8 verification stages (`./verify.sh` + `bun test --timeout 15000 --parallel --no-isolate`).

---

## 7. Authentic Live-Pipeline Test Strategy

- **No Synthetic Shortcut Blobs:** Every spell/psionic test calls `executeDnD35eSpellCast` / `manifestDnD35ePower`; every feat/class/race/item test goes through `applyCharacterCreationToPlayer`, chronological `applyLevelUpToActor`, real equip, and live combat/skill/Check hooks; every monster/livestock/swarm test spawns actors via `onDnD35eEntitySpawned` (`hydrateDnD35eActor`) and exercises `advanceMonsterByHitDice`, `mitigateIncomingDamage`, and `executeDowntimeActivity`.
- **Module-Cached `DnD35SystemContent`:** Load `getDnD35SystemContent()` once per test file (not inside each `test()` block) and group assertions sensibly into table-driven suites so `bun test` stays fast and clean under parallel execution.

---

## 8. Task-Specific Planning Considerations *(Self-Extending)*

1. **`exactOptionalPropertyTypes: true` Compliance:** All new optional fields (`DowntimeActivitySpec`, `ConditionFlagDefinition`, `DnD35RaceDefinitionSchema` bridge fields, `applyRace` output) must use conditional object spreads rather than assigning `undefined`.
2. **Exhaustive `DnD35ConditionId` Switch Safety:** Extending `DnD35ConditionId` with 14 SRD values may hit exhaustive `switch` statements in `src/rulesets/dnd35e/` or UI mappers; grep `DnD35ConditionId` in Step 1B of Wave `222A` before finishing edits.
3. **`system_content_*_ids.ts` `< 300L` Hygiene:** Adding `~175+` spell IDs (`222C-1`) and `~105+` feat IDs (`222C-2`) will push `system_content_spell_ids.ts` / `system_content_feat_ids.ts` past 300 lines unless sharded cleanly (e.g., alphabetical/pack arrays imported by `system_content_spell_ids.ts`), preserving `0` `max-lines` lint warnings.
4. **`source_inventory.ts` Monster Classifier (`Q3` Option B):** `scripts/audit-dnd35e-corpus/source_inventory.ts:442-448` currently hardcodes every monster document to `'stub'`. Updating `extractMonsterEntries` + `classifyBaseDocumentQuality` to recognize backfilled `## Stat Block` markdown lets only the canonical backfilled monsters become `sourceQuality: 'complete'` while the untouched `~925` stub files remain `'stub'` / `'source-blocked'`.
5. **Deity Honest-Guardrail Preservation:** Both `19` `declared-only` deities and `18` `authorable-now` deities stay strictly below `verified-implemented` across all of Milestone 222 (`validate-audit-catalogue.ts` rejects any `deities:*` row with `readiness === 'verified-implemented'`). M222 focuses on validating deity domain/cleric mechanics while leaving pantheon authoring for Milestone 223.
