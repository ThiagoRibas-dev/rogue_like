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

---

# Wave `222C-3` Phase 2 Implementation Plan (Pass 2 — Detailed Blueprint) — `22` `authorable-now` Classes, `47` UA Variant Races, `38` Supporting Feats, `4` ToB Starter Maneuvers, Epic Chassis Scaling & `4` Class Spell Lists

> **Status:** Wave `222C-3` Phase 2 Implementation Plan — **Pass 2 (Full Detail Blueprint)** Ready for Approval (`AGENTS.md` §1 Gate — zero `.ts`, `.json`, or audit files modified until approved).  
> **Confirmed Phase 1 Rulings:** `11` Base + `11` Prestige = `22` classes; `47` UA variant races (`10` elemental + `37` environmental incl. `ua_aquatic_elf`); patch `"16"` → `"10"` in `docs/dnd35e/corpus/catalogue/audit/rules.jsonl:223` now in `222C-3`; HoH RAW `Archivist` (`Int` DCs & max level / `Wis` bonus slots) and doc RAW **d6** HD for `Skullclan Hunter` & `Wonderworker`; mandatory SRD `HD >= 21`/`22` Epic Attack/Save scaling (`Legendary Dreadnought`); `33` supporting feats + **`5` core MoI Incarnum feats** + **`4` Lv1 starter ToB maneuvers/stances**; dedicated `222C-3c` spell-list `levelByClass` tagging (`52/50/37/51` matches).

## Wave `222C-3` Phase 2 Checklist (`AGENTS.md`)

- [x] **Re-Evaluate Generalizations Against Concrete Design (§9):** Verified concrete schemas, exact file paths/line numbers, reuse contracts, explicit non-goals, and TypeScript diffs across every Tier-2 primitive — reusing **`channel_spell.ts` (`all_hits_this_round`)**, **`attack_routine.ts` (`weapon_bypass:*`)**, **`tactical_deck.system.ts` (`action_recovery`)**, and **`incarnum.ts` (`meldshaperProfile`)** directly.
- [x] **SPOC & Reuse Table (§10):** Scheduled all Tier-2 SPOC extensions as **Step 1 (`222C-3a`)** before any Tier-3 JSON authoring (`222C-3b`/`222C-3c`), mapping legacy hardcode eviction (including **Pass 2 catches**: `dnd35e_ranged_adapter.ts:245` inline Epic iterative formula, `builder_spells.ts:22, 82` missing `'spontaneous_full_list'`, `combat/lethal_interception.ts:222` 6th `saveDcAbility` site, and `system_content_files.ts` 279-line `<300L` overflow).
- [x] **Declarative Purity & Canonical Schema Audit (§11):** Confirmed zero class-ID, race-ID, or feat-ID branches in `.ts`; verified every mechanic passes the **"New Content Mod" Litmus Test** and executes zero uncached Zod `.parse()` in hot loops.
- [x] **Itemized Tier-3 Content Blueprints (§12):** Documented exact schemas, prerequisites, chassis, mechanics, and IDs for all `38` supporting feats, `4` ToB maneuvers/stances, `11` base classes, `11` prestige classes, `47` UA variant races, `190` spell-list `levelByClass` tags, and the `audit/rules.jsonl:223` patch.
- [x] **Cascading Effects & Dependency Check (§13):** Checked downward dependency direction (`lint:arch`), `<300L` ID registry sharding (extracting `CLASS_IDS` into `src/rulesets/dnd35e/system_content_class_ids.ts`), save-schema backward compatibility, `run-validator.ts` parity, and `docs/ssot/ssot_dnd35e.json` -> `docs/SSOT_DND35E.md` sync.
- [x] **Authentic Live-Pipeline Test Strategy (§15):** Planned concrete assertions across 3 real-pipeline suites (`m222c3_base_classes.test.ts`, `m222c3_prestige_classes_epic.test.ts`, `m222c3_ua_variant_races.test.ts`).
- [x] **Task-Specific Planning Considerations *(Self-Extending)* (§16):** Resolved 8 concrete implementation & ordering traps uncovered during Pass 1 + Pass 2 code audits.

---

## 9. Concrete Tier-2 Primitive Designs, Reuse Contracts & Exact Integration Snippets (`222C-3a`)

### 9.1 Already-Shipped SPOCs Reused Directly (Zero Parallel Pipelines)

1. **`Duskblade` `Arcane Channeling` (Lv3 `next_hit` & Lv13 `all_hits_this_round`):** `src/rulesets/dnd35e/magic/channel_spell.ts:435` + `DnD35ChannelSpellProfileSchema` (`src/rulesets/dnd35e/types/system/effect_system.types.ts:362–372`) already implement both `dischargeMode: 'next_hit'` and `dischargeMode: 'all_hits_this_round'`. We only update the 3 `governingAbility` save-DC reads at `channel_spell.ts:324, 465, 683` to honor `saveDcAbility`.
2. **`Skullclan Hunter` `Sword of Light` & `Sword of Darkness`:** `src/rulesets/dnd35e/combat/attack_routine.ts:445, 597` already reads `DND35E_TAG_PREFIX.WeaponBypassPrefix` (`'weapon_bypass:'`) from `selfTags`, and `src/rulesets/dnd35e/combat/combat_exchange_roll_phase.ts:119` already checks `bypassTags.includes('ghost_touch')`. Authoring `grantedTags: ['weapon_bypass:good', 'weapon_bypass:silver', 'weapon_bypass:magic']` (Lv5) and `grantedTags: ['weapon_bypass:ghost_touch']` (Lv9) works natively.
3. **`Swordsage` & `Warblade` `action_recovery` & `Incarnate` / `Soulborn` `meldshaperProfile`:** `tactical_deck.system.ts:37`, `initiator.ts:207`, and `incarnum.ts:187` already implement `refreshPolicy: 'action_recovery'`, full `meldshaperProfile` (`Crown..Soul`, Lv1–3 zero rows for Soulborn), and `allowedAlignments` exact subsets.
4. **Formula Modifiers & Stacking Primitives:** `DnD35ModifierValueFormulaSchema` (`ability_modifier` + `capByActorMetric` + `selfTags*`) handles `Jester's Audacity`, `Swordsage AC Bonus`, and `Warblade Battle Clarity`; `trait:unencumbered_speed` handles `Mamluk` Lv7 (`War-Hardened`); `stackWithSameTypeGroup` handles `Legendary Dreadnought` `Thick Skinned` DR `3/-`; `toughness.json` (`repeatable: { mode: 'stacking' }`) handles `Mamluk` Lv5.

---

### 9.2 Primitive A — SRD Epic Attack & Save Scaling (`src/rulesets/dnd35e/progression.ts` + `dnd35e_ranged_adapter.ts:245`)

- **Reuse Contract:** Computes SRD Epic Attack Bonus (`+floor((totalHD - 19) / 2)` for `totalHD >= 21`) and SRD Epic Save Bonus (`+floor((totalHD - 20) / 2)` for `totalHD >= 22`) inside `aggregateProgressionChassis`, strictly preserving `totalHD <= 20` bit-for-bit and keeping `MAX_ITERATIVE_ATTACKS = 4`. Also replaces the inline iterative-count formula at `src/rulesets/dnd35e/cartridge/dnd35e_ranged_adapter.ts:245` with `getIterativeBabSequence(totalBab).length` (Pass 2 catch: inline formula previously produced 5 shots at BAB +21!).
- **Non-Goal:** Does not add Epic spellcasting seeds/feats or grant >4 iterative weapon attacks.

```typescript
// src/rulesets/dnd35e/progression.ts
const EPIC_ATTACK_THRESHOLD_HD = 21;
const EPIC_SAVE_THRESHOLD_HD = 22;
const EPIC_ATTACK_HD_OFFSET = 19;
const EPIC_SAVE_HD_OFFSET = 20;
const EPIC_BONUS_DIVISOR = 2;

/** SRD Epic Attack Bonus: +1 at 21st HD and +1 every 2 HD thereafter (+3 at 25 HD). */
export function computeEpicAttackBonus(totalHd: number): number {
  const safeHd = Math.max(0, dndFloor(totalHd));
  return safeHd >= EPIC_ATTACK_THRESHOLD_HD ? dndFloor((safeHd - EPIC_ATTACK_HD_OFFSET) / EPIC_BONUS_DIVISOR) : 0;
}

/** SRD Epic Save Bonus: +1 at 22nd HD and +1 every 2 HD thereafter (+2 at 24 HD). */
export function computeEpicSaveBonus(totalHd: number): number {
  const safeHd = Math.max(0, dndFloor(totalHd));
  return safeHd >= EPIC_SAVE_THRESHOLD_HD ? dndFloor((safeHd - EPIC_SAVE_HD_OFFSET) / EPIC_BONUS_DIVISOR) : 0;
}

// Inside aggregateProgressionChassis(...):
// Pre-epic levels (1..20 across tracks) sum normally via track BAB/save curves.
// Note: for any class track extending past level 20 (or multiclass HD > 20), only the first
// 20 total HD accrue non-epic BAB/save curve increments; HD 21+ accrue Epic Attack & Epic Save!
let remainingPreEpicHd = 20;
for (const track of tracks) {
  const levels = Math.max(0, dndFloor(track.levels));
  if (levels === 0) continue;
  const preEpicContribution = Math.min(levels, remainingPreEpicHd);
  remainingPreEpicHd = Math.max(0, remainingPreEpicHd - preEpicContribution);
  totalHD += levels;
  if (preEpicContribution > 0) {
    // If track has explicitBab/Saves for its full length and stayed within pre-epic HD, use explicit;
    // otherwise evaluate curves up to preEpicContribution so HD 21+ never double-counts pre-epic BAB!
    const useExplicit = preEpicContribution === levels;
    totalBab += useExplicit && track.explicitBab !== undefined
      ? track.explicitBab
      : evaluateBabCurve(track.babCurve, preEpicContribution);
    fortSave += useExplicit && track.explicitFort !== undefined
      ? track.explicitFort
      : evaluateSaveCurve(track.fortCurve, preEpicContribution);
    refSave += useExplicit && track.explicitRef !== undefined
      ? track.explicitRef
      : evaluateSaveCurve(track.refCurve, preEpicContribution);
    willSave += useExplicit && track.explicitWill !== undefined
      ? track.explicitWill
      : evaluateSaveCurve(track.willCurve, preEpicContribution);
  }
  // HP still rolls across all `levels` (including Epic HD 21+)
}
const epicAttack = computeEpicAttackBonus(totalHD);
const epicSave = computeEpicSaveBonus(totalHD);
totalBab += epicAttack;
fortSave += epicSave;
refSave += epicSave;
willSave += epicSave;
```

```typescript
// src/rulesets/dnd35e/cartridge/dnd35e_ranged_adapter.ts:243-246 (Pass 2 Catch — SPOC Reuse)
const iterativeCount =
  options.isFullAttack === true && options.forceSingleShot !== true
    ? getIterativeBabSequence(totalBab).length
    : 1;
```

*(Note why `remainingPreEpicHd = 20` is crucial: a Fighter 20 / Barbarian 5 has `25 HD`, where Fighter 20 gives `+20` pre-epic BAB and Barbarian 5 contributes `0` pre-epic BAB + `+3` Epic Attack = **`+23` BAB** per SRD Epic Level rules — NOT `+25 + 3 = +28`! Likewise Fighter 20 / Legendary Dreadnought 5 gets `+20` + `+3` = `+23` BAB. Existing HD <= 20 tests remain 100% identical because `preEpicContribution === levels` for all tracks when `totalHD <= 20`.)*

---

### 9.3 Primitive B — Generalized `PrerequisiteNode` AST (`prerequisite_types.ts`, `prerequisites.ts`, `prerequisite_schema.types.ts`, `prerequisite_validator.ts`, `builder_prereq_context.ts`, `builder_levelup_prereq_context.ts`)

- **Reuse Contract:** Three backward-compatible AST extensions serving `Archmage`, `Wonderworker`, `Skullclan Hunter`, `Fortune's Friend`, `Sudden Empower/Maximize`, and future mods:
  1. **`min_feat_count`:** Keep `pool?: 'metamagic_or_item_creation'` optional; add `featCategory?: string`, `featTag?: string`, `distinctTargetsForFeatId?: string`.
  2. **`min_spell_level`:** Add optional `minDistinctSchools?: number` evaluated against `context.maxSpellLevelBySchool`.
  3. **`min_scaling_pool`:** New union member `{ readonly type: 'min_scaling_pool'; readonly poolId: string; readonly minValue: number }` reading `context.scalingPools?.[node.poolId] ?? 0`.
- **Exhaustive Switch Audit (verified via `grep` across `src/rulesets/dnd35e/`):** Only `prerequisites.ts:184` and `validation/prerequisite_validator.ts:117` switch exhaustively over `PrerequisiteNode['type']`.

```typescript
// src/rulesets/dnd35e/prerequisite_types.ts
| {
    readonly type: 'min_feat_count';
    readonly pool?: 'metamagic_or_item_creation' | undefined;
    readonly featCategory?: string | undefined;
    readonly featTag?: string | undefined;
    readonly distinctTargetsForFeatId?: string | undefined;
    readonly minCount: number;
  }
| {
    readonly type: 'min_spell_level';
    readonly tradition: 'arcane' | 'divine' | 'any';
    readonly minSpellLevel: number;
    readonly castingMode?: 'prepared' | 'spontaneous' | 'any' | undefined;
    readonly school?: DnD35SpellSchool | undefined;
    readonly minSchoolSpellCount?: number | undefined;
    readonly minDistinctSchools?: number | undefined;
  }
| {
    readonly type: 'min_scaling_pool';
    readonly poolId: string;
    readonly minValue: number;
  }

// PrerequisiteEvalContext additions:
readonly featCountByCategory?: Readonly<Record<string, number>> | undefined;
readonly featCountByTag?: Readonly<Record<string, number>> | undefined;
readonly scalingPools?: Readonly<Record<string, number>> | undefined;
```

```typescript
// src/rulesets/dnd35e/prerequisites.ts — evaluation branches
case 'min_feat_count': {
  if (node.distinctTargetsForFeatId !== undefined) {
    const prefixColon = `${node.distinctTargetsForFeatId}:`;
    const prefixUnder = `${node.distinctTargetsForFeatId}_`;
    const targets = new Set<string>();
    for (const rawFeat of context.feats) {
      if (rawFeat.startsWith(prefixColon)) {
        targets.add(rawFeat.slice(prefixColon.length));
      } else if (rawFeat.startsWith(prefixUnder)) {
        targets.add(rawFeat.slice(prefixUnder.length));
      }
    }
    return targets.size >= node.minCount;
  }
  if (node.featCategory !== undefined) {
    return (context.featCountByCategory?.[node.featCategory] ?? 0) >= node.minCount;
  }
  if (node.featTag !== undefined) {
    return (context.featCountByTag?.[node.featTag] ?? 0) >= node.minCount;
  }
  if (context.metamagicOrItemCreationFeatCount !== undefined) {
    return context.metamagicOrItemCreationFeatCount >= node.minCount;
  }
  const count = context.feats.filter((f) => FALLBACK_METAMAGIC_CRAFT_FEATS.has(f.split(':')[0]!)).length;
  return count >= node.minCount;
}

case 'min_spell_level': {
  // Existing school / minSchoolSpellCount checks preserved...
  if (node.minDistinctSchools !== undefined) {
    const schoolsMeetingLevel = Object.values(context.maxSpellLevelBySchool ?? {}).filter(
      (maxLvl) => maxLvl !== undefined && maxLvl >= node.minSpellLevel
    ).length;
    if (schoolsMeetingLevel < node.minDistinctSchools) return false;
  }
  // Existing tradition / castingMode check preserved...
}

case 'min_scaling_pool':
  return (context.scalingPools?.[node.poolId] ?? 0) >= node.minValue;
```

```typescript
// src/rulesets/dnd35e/builder/builder_prereq_helpers.ts — new SPOC helpers
export function countFeatsByCategoryAndTag(
  featIds: ReadonlyArray<string>,
  sysContent?: DnD35SystemContent
): {
  readonly featCountByCategory: Readonly<Record<string, number>>;
  readonly featCountByTag: Readonly<Record<string, number>>;
} {
  const byCategory: Record<string, number> = {};
  const byTag: Record<string, number> = {};
  if (!sysContent) return { featCountByCategory: byCategory, featCountByTag: byTag };
  for (const rawId of featIds) {
    const baseId = rawId.split(':')[0]!;
    const def = sysContent.feats[rawId] ?? sysContent.feats[baseId];
    if (!def) continue;
    const cat = def.featCategory ?? (def.metamagicDescriptor !== undefined ? 'metamagic' : undefined);
    if (cat) byCategory[cat] = (byCategory[cat] ?? 0) + 1;
    for (const tag of def.effectBundle?.grantedTags ?? []) {
      byTag[tag] = (byTag[tag] ?? 0) + 1;
    }
  }
  return { featCountByCategory: byCategory, featCountByTag: byTag };
}
```

- Both `buildPrerequisiteContextForActor` (`builder_prereq_context.ts`) and `buildPostLevelUpPrerequisiteContext` (`builder_levelup_prereq_context.ts`) populate `featCountByCategory`, `featCountByTag`, and `scalingPools` (using `dndData.scalingPools` + projected new scaling pools on level-up via `collectActorScalingPools` / `dndData.scalingPools`).
- `prerequisite_validator.ts` adds `case 'min_scaling_pool': return;` and validates `node.distinctTargetsForFeatId` exists in `sys.feats` inside `case 'min_feat_count':`.

---

### 9.4 Primitive C — Dual-Ability Casting, `'spontaneous_full_list'`, `spellListAliasIds`, `addsDomainSpellsToKnown`, `High Arcana` & `Wonderworker` Slots

- **Reuse Contract:**
  1. **Schema Additions (`dnd35e_system.types.ts` & `dnd35e.types.ts`):**
     - `spellAcquisitionMode`: `'none' | 'spellbook_scribed' | 'spontaneous_known' | 'prayerbook_full_list' | 'spontaneous_full_list'` (non-`'none'` on `DnD35ClassSpellbookState`).
     - `DnD35ClassDefinitionSchema`: optional `saveDcAbility?: AbilityId`, `bonusSlotsAbility?: AbilityId`, `addsDomainSpellsToKnown?: boolean`.
     - `DnD35ClassSpellbookState`: optional `saveDcAbility?: AbilityId`, `bonusSlotsAbility?: AbilityId`, `sacrificedSlotsByLevel?: Readonly<Record<string, number>>`, `bonusSlotsByLevel?: Readonly<Record<string, number>>`.
     - `DnD35CharacterLevelRecord` & `LevelUpChoice` (`builder_core.ts`): optional `sacrificedSpellSlotsByClass?: Readonly<Record<string, Readonly<Record<string, number>>>>` and `bonusSpellSlotsByClass?: Readonly<Record<string, Readonly<Record<string, number>>>>`.
  2. **Unified Alias Lookup SPOCs (`ledger_features_spells.ts:178` & `builder_spell_eligibility.ts:30`):**
     ```typescript
     // src/rulesets/dnd35e/progression/ledger_features_spells.ts
     export function resolveSpellLevelForActorClass(
       spell: Pick<DnD35SpellDefinition, 'id' | 'levelByClass'>,
       classId: string,
       expandedSpellLevels?: Readonly<Record<string, number>>,
       spellListAliasIds?: ReadonlyArray<string>
     ): number | undefined {
       const direct = spell.levelByClass[classId];
       if (direct !== undefined) return direct;
       if (spellListAliasIds) {
         for (const aliasId of spellListAliasIds) {
           const aliasLvl = spell.levelByClass[aliasId];
           if (aliasLvl !== undefined) return aliasLvl;
         }
       }
       return expandedSpellLevels?.[spell.id];
     }
     ```
     - `getSpellLevelForClass` (`builder_spell_eligibility.ts:30`) accepts optional `spellListAliasIds` (falling back to `getLastLoadedDnD35SystemContent()?.classes?.[classId]?.spellListAliasIds`) and checks aliases immediately after `spell.levelByClass[classId]`.
     - `resolveClassSpellAcquisitionMode` (`builder_spell_eligibility.ts:114`) and `ClassSpellSelectionBudget` (`builder_spells.ts:22, 82`) include `'spontaneous_full_list'` (returning `requiresManualSelection: false` just like `'prayerbook_full_list'`).
  3. **Full-List Spontaneous + `Advanced Learning` + `Mystic` Domain-Known + Slot Ledgers (`ledger_features_spells.ts:224–312`):**
     ```typescript
     // Full-list scan applies to BOTH 'prayerbook_full_list' AND 'spontaneous_full_list':
     if (spellAcquisitionMode === 'prayerbook_full_list' || spellAcquisitionMode === 'spontaneous_full_list') {
       if (maxCastableSpellLevel >= 0) {
         for (const spell of Object.values(sysContent.spells)) {
           if (!isSpellAlignmentAllowedForActor(spell, classDef.id, alignment, { classDef, deityAlignment }).allowed) {
             continue;
           }
           const classLvl = resolveSpellLevelForActorClass(
             spell,
             classDef.id,
             expandedSpellLevels,
             classDef.spellListAliasIds
           );
           if (classLvl !== undefined && classLvl <= maxCastableSpellLevel) {
             knownSet.add(spell.id);
           }
         }
         // Domain spells on full-list prepared classes (Cleric/Druid)
         if (spellAcquisitionMode === 'prayerbook_full_list' && grantsDomainSlots && domains.length > 0) { ... }
       }
       // CRITICAL: Still merge explicit learnedSpellsByClass / learnedSpells on 'spontaneous_full_list'
       // so Beguiler & Warmage Advanced Learning off-list spells are preserved!
       if (spellAcquisitionMode === 'spontaneous_full_list') {
         for (const rec of levelHistory) {
           for (const spId of rec.learnedSpellsByClass?.[classDef.id] ?? []) knownSet.add(spId);
           if (rec.classId === classDef.id) {
             for (const spId of rec.learnedSpells) knownSet.add(spId);
           }
         }
       }
     } else {
       // Existing 'spellbook_scribed' & 'spontaneous_known' logic using classDef.spellListAliasIds
       // PLUS Mystic `addsDomainSpellsToKnown === true`:
       if (classDef.addsDomainSpellsToKnown === true && domains.length > 0 && maxCastableSpellLevel >= 0) {
         for (const domSpellId of collectActorDomainSpellIds(
           domains,
           sysContent.domains,
           sysContent.spells,
           maxCastableSpellLevel
         )) {
           const spDef = sysContent.spells[domSpellId];
           if (!spDef || isSpellAlignmentAllowedForActor(spDef, classDef.id, alignment, { classDef, deityAlignment }).allowed) {
             knownSet.add(domSpellId);
           }
         }
       }
     }

     // Aggregate High Arcana sacrificed slots & Wonderworker bonus slots from levelHistory:
     const sacrificedSlotsByLevel: Record<string, number> = {};
     const bonusSlotsByLevel: Record<string, number> = {};
     for (const rec of levelHistory) {
       for (const [lvlKey, delta] of Object.entries(rec.sacrificedSpellSlotsByClass?.[classDef.id] ?? {})) {
         if (delta > 0) sacrificedSlotsByLevel[lvlKey] = (sacrificedSlotsByLevel[lvlKey] ?? 0) + delta;
       }
       for (const [lvlKey, delta] of Object.entries(rec.bonusSpellSlotsByClass?.[classDef.id] ?? {})) {
         if (delta > 0) bonusSlotsByLevel[lvlKey] = (bonusSlotsByLevel[lvlKey] ?? 0) + delta;
       }
     }
     // Conditionally spread saveDcAbility, bonusSlotsAbility, sacrificedSlotsByLevel, bonusSlotsByLevel
     // onto spellbooks[classDef.id] (honoring exactOptionalPropertyTypes: true).
     ```
  4. **Fixing Pass-2 Bugs in `builder_prereq_helpers.ts:127, 156–189`:**
     - Clamp `const clampedLevel = Math.min(classDef.maxLevel, effectiveLevel);` before `classDef.progression.find((r) => r.level === clampedLevel)` so Epic casters (`effectiveLevel > 20`) retain 9th-level spell access for PrC checks!
     - Change line 156 to `if (classDef.spellAcquisitionMode === 'prayerbook_full_list' || classDef.spellAcquisitionMode === 'spontaneous_full_list')` and route level lookups through `resolveSpellLevelForActorClass(spellDef, classDef.id, bookExpanded, classDef.spellListAliasIds)`.
  5. **Dual-Ability Slot & Save-DC Math Across ALL 6 Call Sites:**
     - **`spellbook_slots.ts:87–128` (`computeClassLevelSlotSummaries`):**
       ```typescript
       const abScore = effectiveAbilities?.[book.governingAbility]?.base ?? 10;
       const bonusAbId = book.bonusSlotsAbility ?? book.governingAbility;
       const bonusAbScore = effectiveAbilities?.[bonusAbId]?.base ?? 10;
       const saveDcAbId = book.saveDcAbility ?? book.governingAbility;
       const saveDcAbScore = effectiveAbilities?.[saveDcAbId]?.base ?? 10;
       const saveDcAbMod = computeAbilityModifier(saveDcAbScore);
       // Inside 0..9 loop:
       const abilityBonusSlots = canCast && lvl > 0 ? computeBonusSpellSlots(bonusAbScore, lvl) : 0;
       const extraGrantedSlots = canCast ? (book.bonusSlotsByLevel?.[lvlKey] ?? 0) : 0;
       const sacrificedSlots = book.sacrificedSlotsByLevel?.[lvlKey] ?? 0;
       const bonusSlots = abilityBonusSlots + extraGrantedSlots;
       const generalSlots = canCast ? Math.max(0, baseSlots + bonusSlots - sacrificedSlots) : 0;
       // saveDc: 10 + lvl + saveDcAbMod
       ```
     - **`spell_cast_resolver.ts:613–662, 837, 1369`:**
       - Line 613: keep `govAbilityId` (`book.governingAbility`) for `govAbScore` (`canCastSpellOfLevel`), and compute `saveDcAbilityId = isSla || !book ? (castContext.slaSaveAbilityId ?? 'cha') : (book.saveDcAbility ?? book.governingAbility)` + `saveDcAbMod = casterDag.dagResult.effectiveAbilityModifiers[saveDcAbilityId]`. Pass `saveDcAbilityModifier: saveDcAbMod` to `resolveCastPipeline` (`spellcasting.ts:190` optional param defaulting to `computeAbilityModifier(params.keyAbilityScore)`), and use `saveDcAbMod` at lines 837 (`Smiting Spell`) & 1369 (`Delayed Echo`).
     - **`ui/dnd35e_quickcast_model.ts:467–469`:** Read `book.saveDcAbility ?? book.governingAbility` for displayed Save DC.
     - **`cartridge/dnd35e_lifecycle_adapter.ts:192`:** Read `spellbooks[0]?.saveDcAbility ?? spellbooks[0]?.governingAbility ?? 'wis'`.
     - **`magic/channel_spell.ts:324, 465, 683`:** Read `book.saveDcAbility ?? book.governingAbility`.
     - **`combat/lethal_interception.ts:222` (Pass 2 Catch):** Read `slotCandidate.book.saveDcAbility ?? slotCandidate.book.governingAbility`.

---

### 9.5 Primitive D — `Armored Mage` ASF, `Warmage Edge` (`spell_damage`), `Weapon Aptitude`, `bonusFeatPool` Filters, `Divine Strike`, `Ranged Precision` / `Sharp-Shooting` / `Close Combat Shot` & `Mamluk` Armor Speed

1. **Protocol Keys (`src/rulesets/dnd35e/constants/protocol_keys.constants.ts`):**
   - `DND35E_RULE_KEY`:
     - `IgnoreAsfLightArmor: 'ignore_asf_light_armor'`
     - `IgnoreAsfMediumArmor: 'ignore_asf_medium_armor'`
     - `IgnoreAsfHeavyArmor: 'ignore_asf_heavy_armor'`
     - `IgnoreAsfLightShield: 'ignore_asf_light_shield'`
     - `IgnoreAsfHeavyShield: 'ignore_asf_heavy_shield'`
     - `IgnoreMediumArmorSpeedPenalty: 'ignore_medium_armor_speed_penalty'`
     - `NoRangedAoo: 'no_provoke_ranged_aoo'`
     - `HalveCoverAcBonus: 'halve_cover_ac_bonus'`
     - `RangedPrecisionRangeFt: 'ranged_precision_range_ft'`
   - `DND35E_TAG_PREFIX`:
     - `SneakBypassCritImmunePrefix: 'sneak_bypass_crit_immune:'`

2. **Declarative `Armored Mage` ASF Exemption (`src/rulesets/dnd35e/magic/spell_cast_helpers.ts:814`):**
   ```typescript
   export function collectEquippedArcaneSpellFailure(state: GameState, casterId: EntityId): number {
     const equip = getComponent(state, casterId, ComponentType.Equipment) as EquipmentComponent | undefined;
     if (!equip) return 0;
     const casterDag = evaluateDnD35eEntityDAG(state, casterId);
     const rules = casterDag?.ruleOverrides ?? [];
     const hasRule = (key: string): boolean => rules.some((r) => r.ruleKey === key && r.value === true);
     const ignoreLightArmor = hasRule(DND35E_RULE_KEY.IgnoreAsfLightArmor);
     const ignoreMediumArmor = hasRule(DND35E_RULE_KEY.IgnoreAsfMediumArmor);
     const ignoreHeavyArmor = hasRule(DND35E_RULE_KEY.IgnoreAsfHeavyArmor);
     const ignoreLightShield = hasRule(DND35E_RULE_KEY.IgnoreAsfLightShield);
     const ignoreHeavyShield = hasRule(DND35E_RULE_KEY.IgnoreAsfHeavyShield);

     let totalAsf = 0;
     for (const slot of equip.slots) {
       if (slot.equippedItem === null || slot.suppressed === true) continue;
       const itemComp = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
       if (!itemComp) continue;
       const rawDef = getDnD35ItemDefinition(state.campaign, itemComp.itemId);
       const def = rawDef
         ? resolveEffectiveItemDefinition(rawDef, getDnD35ItemsRegistry(state.campaign), itemComp)
         : undefined;
       const asf = def?.armorStats?.arcaneSpellFailure ?? 0;
       if (asf <= 0 || !def?.armorStats) continue;
       const cat = def.armorStats.armorCategory;
       const tags = def.tags ?? [];
       const isShield = cat === 'shield' || tags.includes('shield');
       const isTowerShield = tags.includes('tower_shield') || def.id.includes('tower_shield');
       if (isShield) {
         if (isTowerShield) {
           totalAsf += asf; // Never exempted by light/heavy shield Armored Mage
           continue;
         }
         const isHeavyShield = tags.includes('heavy_shield') || def.id.includes('heavy_shield');
         if ((isHeavyShield && ignoreHeavyShield) || (!isHeavyShield && (ignoreLightShield || ignoreHeavyShield))) {
           continue;
         }
       } else {
         if (
           (cat === 'light' && (ignoreLightArmor || ignoreMediumArmor || ignoreHeavyArmor)) ||
           (cat === 'medium' && (ignoreMediumArmor || ignoreHeavyArmor)) ||
           (cat === 'heavy' && ignoreHeavyArmor)
         ) {
           continue;
         }
       }
       totalAsf += asf;
     }
     return Math.min(100, totalAsf);
   }
   ```

3. **`Warmage Edge` (`targetStat: 'spell_damage'` in `src/rulesets/dnd35e/magic/spell_cast_effects.ts` & `spell_cast_resolver.ts`):**
   - Add `readonly casterStatModifiers?: ReadonlyArray<StatModifier> | undefined;` and `readonly casterSelfTags?: ReadonlyArray<string> | undefined;` to `ApplySpellEffectsContext` (passed from `spell_cast_resolver.ts` where `casterDag` is already computed — zero extra DAG calls!) and `appliedSpellDamageBonus?: boolean;` to `AppliedTargetSpellEffectsTracker`.
   - Inside `applySingleSpellUnit` `case 'damage':` (lines 534–543):
     ```typescript
     if (!tracker.appliedSpellDamageBonus && ctx.casterStatModifiers && ctx.casterStatModifiers.length > 0) {
       const spellDmgMods = ctx.casterStatModifiers.filter((m) => m.targetStat === 'spell_damage');
       if (spellDmgMods.length > 0) {
         const targetSelfTags = evaluateDnD35eEntityDAG(runningState, targetId)?.selfTags ?? [];
         const bonusDmg = Math.max(
           0,
           resolveTypedModifiers(spellDmgMods, {
             selfTags: ctx.casterSelfTags ?? [],
             targetTags: targetSelfTags,
             effectTags: [CONSOLE_EFFECT_TAG.Spell, `school:${spell.school}`, `damage:${unit.damageType}`]
           })
         );
         if (bonusDmg > 0) {
           totalAmt += bonusDmg;
           tracker.appliedSpellDamageBonus = true;
         }
       }
     }
     ```
     *(Applies once per damaging HP spell per CArc p. 12 — never to ability damage or non-damaging spells — BEFORE save-for-half / alignment multipliers!)*

4. **`Weapon Aptitude` (`effectiveClassLevelContribution`) & `bonusFeatPool` Filters (`effect_system.types.ts`, `builder_prereq_context.ts`, `builder_levelup_prereq_context.ts`, `builder_feats.ts`):**
   - Add to `DnD35ClassFeatureDetailSchema` (`effect_system.types.ts:1295`):
     ```typescript
     effectiveClassLevelContribution: z.object({
       targetClassId: z.string().min(1),
       offset: z.number().int().default(0),
       minClassLevel: z.number().int().min(1).default(1)
     }).optional(),
     bonusFeatPoolIgnorePrerequisites: z.boolean().optional(),
     bonusFeatAllowedCategories: z.array(z.string().min(1)).optional(),
     bonusFeatAllowedTags: z.array(z.string().min(1)).optional(),
     ```
   - In `builder_prereq_context.ts` & `builder_levelup_prereq_context.ts`, right after populating `classLevels`:
     ```typescript
     for (const track of simulatedTracks) {
       if (track.trackCategory === 'racial_hd' || track.levels <= 0) continue;
       const cDef = classRegistry[track.trackId];
       if (!cDef) continue;
       const activeForTrack = collectClassFeaturesUpToLevel(cDef, track.levels, selectedAcfs);
       for (const featKey of activeForTrack) {
         const contrib = cDef.featureDetails[featKey]?.effectiveClassLevelContribution;
         if (contrib && track.levels >= contrib.minClassLevel) {
           const added = Math.max(0, track.levels + contrib.offset);
           if (added > 0) {
             classLevels[contrib.targetClassId] = (classLevels[contrib.targetClassId] ?? 0) + added;
           }
         }
       }
     }
     ```
   - In `builder_feats.ts`:
     - Add `readonly allowedFeatTags?: ReadonlyArray<string> | undefined;` to `FeatSlotDescriptor`.
     - Update `isFeatAllowedInSlot`: check `slot.allowedFeatTags` (`const featTags = featDef.effectBundle?.grantedTags ?? []; return slot.allowedFeatTags.some((t) => featTags.includes(t));`).
     - Update `computeFirstLevelFeatSlotBudget` (`lines 170–179`) & `computeLevelUpFeatSlots` (`lines 364–373`):
       - Support `detail.bonusFeatPool` with `ignorePrerequisites: detail.bonusFeatPoolIgnorePrerequisites ?? true` (preserves Monk/Ranger backward compat while `Warblade`, `Ronin`, `Archivist`, `Legendary Dreadnought` pass `bonusFeatPoolIgnorePrerequisites: false`!).
       - Support `detail.bonusFeatAllowedCategories` (`Wonderworker` `['exalted']`, `Soulborn` `['incarnum']`) and `detail.bonusFeatAllowedTags` (`Fortune's Friend` `['feat_category:luck']`) with `poolType: 'general'` and `ignorePrerequisites: detail.bonusFeatPoolIgnorePrerequisites ?? false`.

5. **`Divine Strike` Crit-Immune Sneak Attack Bypass (`combat_acf_riders.ts:228` & `strike_on_hit_damage.ts:346`):**
   - Add optional `readonly targetSelfTags?: ReadonlyArray<string> | undefined;` to `resolvePrecisionDamageOnHit` params (passed from `strike_on_hit_damage.ts:346` as `defenderEval.selfTags`).
   - Check `attackerSelfTags` for any tag starting with `DND35E_TAG_PREFIX.SneakBypassCritImmunePrefix` (`'sneak_bypass_crit_immune:'`, e.g. `'sneak_bypass_crit_immune:type:undead'`). When `targetImmuneToCrits && !fortificationNegated` and `targetSelfTags` contains the stripped required tag (`'type:undead'`), bypass the crit-immunity guard and roll **full** `${effectiveDice}d6` Sneak Attack! (Note: `fortificationNegated` still blocks precision damage per RAW; `Penetrating Strike` stays intact for non-bypassed crit-immune targets.)

6. **`Ranged Precision`, `Extended Precision`, `Sharp-Shooting` & `Close Combat Shot` (`cartridge/dnd35e_ranged_adapter.ts`):**
   - Add optional `readonly isRangedPrecisionShot?: boolean | undefined;` to `resolveDnD35eRangedAttack` options and `readonly rangedPrecisionDiceUsed?: number | undefined;` to `DnD35eRangedAttackResult`.
   - **Sharp-Shooting (`halve_cover_ac_bonus`):** When `!deniesCover && !options.isTotalCover && hasSharpShooting && (options.coverAcBonus ?? 0) > 0`, reduce cover AC bonus by `2` (or halve, min `0`: `+4` standard cover -> `+2` per CW p. 105!).
   - **Ranged Precision & Extended Precision (`ranged_precision_range_ft`):** Read max precision range from `rules` (`RangedPrecisionRangeFt`, default `30`, `60` at Order of the Bow Initiate Lv10). When `options.isRangedPrecisionShot === true && options.isFullAttack !== true && options.distanceFt <= maxPrecisionRangeFt`, force single shot (`shotPenalties = [0]`), check `rangedPrecisionDice = attackerEval.dndData.scalingPools?.['ranged_precision_dice'] ?? 0`, verify target is not crit-immune (`!defenderEval.selfTags.includes('immune:critical_hits')` and `!defenderEval.dndData.immunities.includes('critical_hits')`) and has no concealment (`effectiveConcealmentPercent === 0`), and on hit add `evaluateDiceExpression('${rangedPrecisionDice}d8').total` precision damage (not multiplied on crit!).
   - **Close Combat Shot (`no_provoke_ranged_aoo`):** Export SPOC `doesRangedAttackProvokeAoo(state: GameState, actorId: EntityId): boolean` returning `false` when `NoRangedAoo` rule override is active (true otherwise).

7. **`Mamluk` Medium-Armor Speed (`cartridge/action_budget_hydration.ts:171–181`):**
   - Check `hasIgnoreMediumArmorSpeed` (`DND35E_RULE_KEY.IgnoreMediumArmorSpeedPenalty`). When active, exclude `DND35E_ARMOR_TAG.Medium` from `isMediumOrHeavyArmor` while still penalizing Heavy Armor and Medium/Heavy Encumbrance Load (until Lv7 `War-Hardened` grants `trait:unencumbered_speed`).

---

## 10. SPOC & Reuse Table (`Step 1` Before Any Tier-3 Authoring)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| :--- | :--- | :--- | :--- |
| Epic BAB & Save scaling (`HD >= 21`/`22`) | **Extend** `aggregateProgressionChassis` (`progression.ts`) + fix `dnd35e_ranged_adapter.ts:245` | `builder_prereq_context.ts`, `dnd35e_dag_adapter.ts`, `dnd35e_ranged_adapter.ts`, `level_ledger.ts` | Eliminates inline 5-attack Epic bug & ad-hoc `>= 21` math |
| Prerequisite AST evaluation & validation | **Extend** `evaluatePrerequisiteAST` (`prerequisites.ts`) & `validatePrerequisiteNodeReferences` (`prerequisite_validator.ts`) | `builder_levelup_validation.ts`, `builder_feats.ts`, `run-validator.ts` | Eliminates class-specific PrC gate checks for Archmage/Wonderworker/Skullclan Hunter |
| Class spell-list lookup, aliases & full-list modes | **Extend** `resolveSpellLevelForActorClass` (`ledger_features_spells.ts`), `getSpellLevelForClass` (`builder_spell_eligibility.ts`), `builder_spells.ts`, `builder_prereq_helpers.ts` | Spellbook hydration, builder draft budgets, PrC spell-school checks, loot scrolls | Evicts alias & Epic-level divergence across 4 subsystems |
| Dual-ability slots/DCs, High Arcana & Wonderworker slots | **Extend** `computeClassLevelSlotSummaries` (`spellbook_slots.ts`) + `resolveCastPipeline` (`spellcasting.ts`) + save-DC reads in `spell_cast_resolver.ts`, `ui/dnd35e_quickcast_model.ts`, `cartridge/dnd35e_lifecycle_adapter.ts`, `magic/channel_spell.ts`, `combat/lethal_interception.ts` | All 6 save-DC sites + prepared/spontaneous slot summaries | Single dual-ability slot/DC law for Archivist, Favored Soul, Archmage, Wonderworker |
| Armored Mage ASF exemption | **Extend** `collectEquippedArcaneSpellFailure` (`spell_cast_helpers.ts:814`) | `spell_cast_resolver.ts:627`, `shadow_magic.ts:263` | Zero class-ID switches for Beguiler/Duskblade/Warmage/Urban Savant/Bard |
| `Warmage Edge` spell damage bonus | **Extend** `applySingleSpellUnit` `case 'damage'` (`spell_cast_effects.ts`) | All HP-damaging spells (once per target per cast) | Reuses stacking engine `targetStat: 'spell_damage'` |
| Duskblade `Arcane Channeling` | **Reuse** `channelSpellIntoWeapon` / `dischargeChanneledWeaponSpell` (`channel_spell.ts`) | Duskblade Lv3 (`next_hit`) & Lv13 (`all_hits_this_round`), Ordained Champion | Zero duplicate weapon-channeling code |
| Bonus feat prereq enforcement & tag/category filters | **Extend** `isFeatAllowedInSlot`, `computeFirstLevelFeatSlotBudget`, `computeLevelUpFeatSlots` (`builder_feats.ts`) | `character_builder.ts`, `builder_validation.ts`, `builder_levelup_validation.ts` | Evicts `monk_bonus` / `ignorePrerequisites: true` hardcode on non-Monk pools |
| `Weapon Aptitude` Fighter equivalency | **Extend** `buildPrerequisiteContextForActor` & `buildPostLevelUpPrerequisiteContext` | Fighter-gated feats (`Weapon Specialization`, `Greater Weapon Focus`, etc.) | Zero `if (classId === 'warblade')` checks |
| Sneak Attack vs. crit-immune (`Divine Strike`) | **Extend** `resolvePrecisionDamageOnHit` (`combat_acf_riders.ts:228`) | `strike_on_hit_damage.ts:346` | Generalizes `Divine Strike` alongside `Penetrating Strike` |
| `Ranged Precision`, `Sharp-Shooting`, `Close Combat Shot` | **Extend** `resolveDnD35eRangedAttack` + export `doesRangedAttackProvokeAoo` (`cartridge/dnd35e_ranged_adapter.ts`) | Ranged strikes, cover calc, ranged AoO check | Zero parallel ranged combat pipeline |
| `Sword of Light` / `Sword of Darkness` DR & ghost touch | **Reuse** `DND35E_TAG_PREFIX.WeaponBypassPrefix` (`attack_routine.ts:445, 597`) | Melee & natural attacks | Zero new bypass code |
| `Mamluk` Medium/Heavy armor speed | **Extend** `computeActorTacticalLandSpeedFt` (`cartridge/action_budget_hydration.ts:171`) + reuse `trait:unencumbered_speed` | Tactical speed hydration | Reuses `computeTacticalLandSpeedWithArmor` SPOC |
| Class ID Registry (`<300L` compliance) | **Create** `src/rulesets/dnd35e/system_content_class_ids.ts` imported by `system_content_files.ts` | `DND35E_SYSTEM_CONTENT_FILES` (`loader.ts`, `run-validator.ts`, tests) | Prevents `system_content_files.ts` exceeding 300-line lint cap (`279 + 26 = 305L`) |

---

## 11. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| :--- | :--- | :--- | :--- |
| Armored Mage (`Beguiler`, `Duskblade`, `Warmage`, `Urban Savant`) | `if (['beguiler','warmage',...].includes(classId)) asf = 0` | `ruleOverrides`: `ignore_asf_light_armor` / `ignore_asf_medium_armor` / `ignore_asf_heavy_armor` / `ignore_asf_light_shield` / `ignore_asf_heavy_shield` | **Yes** |
| `Archivist` (`Int` DC / `Wis` slots) & `Favored Soul` (`Cha` slots / `Wis` DC) | `if (classId === 'archivist') bonusAb = 'wis'` | Optional `bonusSlotsAbility` & `saveDcAbility` on `DnD35ClassDefinitionSchema` -> `DnD35ClassSpellbookState` | **Yes** |
| `Beguiler` & `Warmage` full-list spontaneous casting | Copy `prayerbook_full_list` with `if (classId === 'warmage')` | `spellAcquisitionMode: 'spontaneous_full_list'` | **Yes** |
| `Mystic` domain spells added to `spellsKnown` | `if (classId === 'mystic') addDomainSpells()` | `addsDomainSpellsToKnown: true` on `DnD35ClassDefinitionSchema` | **Yes** |
| `Warblade` `Weapon Aptitude` (`Lv - 2` Fighter) | `if (classLevels.warblade >= 3) fighter += ...` | `effectiveClassLevelContribution: { targetClassId: 'fighter', offset: -2, minClassLevel: 3 }` on feature detail | **Yes** |
| `Skullclan Hunter` `Divine Strike` (Sneak vs. Undead) | `if (hasFeature('divine_strike') && isUndead)` | `grantedTags: ['sneak_bypass_crit_immune:type:undead']` read by `resolvePrecisionDamageOnHit` | **Yes** |
| `Archmage` / `Wonderworker` / `Skullclan Hunter` PrC gates | Hardcoded validator branches per PrC | Generalized `min_feat_count`, `min_spell_level.minDistinctSchools`, & `min_scaling_pool` AST nodes | **Yes** |
| `Fortune's Friend` / `Wonderworker` / `Soulborn` bonus feat pools | Separate pool types per class | `bonusFeatAllowedCategories`, `bonusFeatAllowedTags`, `bonusFeatPoolIgnorePrerequisites` | **Yes** |
| `Mamluk` Hardened medium-armor speed | `if (hasFeature('hardened'))` | `ruleOverrides`: `ignore_medium_armor_speed_penalty` (Lv1) + `grantedTags: ['trait:unencumbered_speed']` (Lv7) | **Yes** |

*(Hot-loop discipline: zero uncached Zod `.parse()` calls in DAG, combat, turn, or render loops; all schemas validated once at load/validator boundary.)*

---

## 12. Detailed Tier-3 Authoring Blueprints (`222C-3b` & `222C-3c`)

### 12.1 All `38` Supporting Feats (`public/data/rulesets/dnd35e/feats/*.json`)

| Group | Feat ID | Category / Tags | Exact Prerequisites AST | Core Mechanical Effect |
| :--- | :--- | :--- | :--- | :--- |
| **Urban Savant (1)** | `favored` | `general` | `min_character_level: 1` | `+2` untyped Diplomacy/Gather Info (`organization:favored` tag; Urban Savant prereq) |
| **Wonderworker (2)** | `favored_of_the_companions` | `exalted` | `alignment_in: ['LG','NG','CG']` | Once/day `+1` luck bonus on a roll (`grantedTags: ['exalted:guardinal_patron']`, scaling pool `1/day`) |
| | `knight_of_stars` | `exalted` | `alignment_in: ['LG','NG','CG']` | Once/day `+1` luck bonus on a roll (`grantedTags: ['exalted:eladrin_patron']`, scaling pool `1/day`) |
| **Class Grants (5)** | `sharp_shooting` | `fighter` (`isFighterBonusFeat: true`) | `point_blank_shot`, `precise_shot`, `min_bab: 3` | `ruleOverrides: [{ ruleKey: 'halve_cover_ac_bonus', value: true }]` (`+4` cover -> `+2`) |
| | `sudden_empower` | `metamagic` | `min_feat_count` (`featCategory: 'metamagic', minCount: 1`) | `1/day` Empower Spell without slot increase (`scalingPool: 'sudden_empower_uses'`, `metamagicDescriptor`) |
| | `sudden_enlarge` | `metamagic` | None | `1/day` Enlarge Spell without slot increase (`scalingPool: 'sudden_enlarge_uses'`) |
| | `sudden_widen` | `metamagic` | None | `1/day` Widen Spell without slot increase (`scalingPool: 'sudden_widen_uses'`) |
| | `sudden_maximize` | `metamagic` | `min_feat_count` (`featCategory: 'metamagic', minCount: 1`) | `1/day` Maximize Spell without slot increase (`scalingPool: 'sudden_maximize_uses'`) |
| **Epic Dreadnought Pool (11)** | `epic_prowess` | `epic` (`isFighterBonusFeat: true`) | `min_character_level: 21` | `+1` untyped to all attack rolls (`repeatable: { mode: 'stacking' }`) |
| | `epic_toughness` | `epic` (`isFighterBonusFeat: true`) | `min_character_level: 21` | `+30` max HP (`target: 'hp'`, `repeatable: { mode: 'stacking' }`) |
| | `epic_fortitude` | `epic` | `min_character_level: 21` | `+4` untyped Fortitude save |
| | `fast_healing` | `epic` | `min_character_level: 21`, `min_ability: con 25` | Fast Healing `3` (`target: 'fast_healing'`, `repeatable: { mode: 'stacking' }`) |
| | `improved_combat_reflexes` | `epic` (`isFighterBonusFeat: true`) | `min_character_level: 21`, `min_ability: dex 21`, `combat_reflexes` | Unlimited AoOs/round (`ruleKey: 'unlimited_aoo'`) |
| | `dire_charge` | `epic` (`isFighterBonusFeat: true`) | `min_character_level: 21`, `improved_initiative` | Full attack on first-round charge (`grantedTags: ['epic:dire_charge']`) |
| | `epic_weapon_focus` | `epic` (`isFighterBonusFeat: true`, parameterized `weapon`) | `min_character_level: 21`, `greater_weapon_focus` (same weapon) | `+2` untyped attack with selected weapon |
| | `epic_weapon_specialization` | `epic` (`isFighterBonusFeat: true`, parameterized `weapon`) | `min_character_level: 21`, `epic_weapon_focus` + `greater_weapon_specialization` (same weapon) | `+4` untyped damage with selected weapon |
| | `overwhelming_critical` | `epic` (`isFighterBonusFeat: true`, parameterized `weapon`) | `min_character_level: 21`, `min_ability: str 23`, `cleave`, `great_cleave`, `improved_critical`, `power_attack`, `weapon_focus` | `+1d6`/`+2d6`/`+3d6` bonus crit damage (`grantedTags: ['epic:overwhelming_critical:$selected']`) |
| | `devastating_critical` | `epic` (`isFighterBonusFeat: true`, parameterized `weapon`) | `min_character_level: 21`, `min_ability: str 25`, `overwhelming_critical` | Fort DC `10 + HD/2 + Str` vs death on crit (`grantedTags: ['epic:devastating_critical:$selected']`) |
| | `penetrate_damage_reduction` | `epic` (`isFighterBonusFeat: true`, parameterized `material`) | `min_character_level: 21` | Bypass chosen special material DR (`weapon_bypass:$selected`) |
| **Warblade Bonus Pool (6)** | `blade_meditation` | `general` (parameterized `discipline`) | `min_bab: 4`, `min_discipline_maneuvers` (`minCount: 1`) | `+1` damage & `+1` save DC on maneuvers of chosen discipline; `+2` discipline key skill |
| | `ironheart_aura` | `general` | `min_discipline_maneuvers` (`discipline: 'iron_heart', minCount: 1`) | Allies within 10ft gain `+2` morale bonus on saves while in Iron Heart stance |
| | `stone_power` | `general` | `min_ability: str 13`, `min_discipline_maneuvers` (`discipline: 'stone_dragon', minCount: 1`) | Trade up to `-5` attack for `2x` temp HP (max 10 temp HP) |
| | `tiger_blooded` | `general` | `min_discipline_maneuvers` (`discipline: 'tiger_claw', minCount: 1`) | Push opponent 5ft on Tiger Claw strike while shifting/raging (`grantedTags: ['tob:tiger_blooded']`) |
| | `unnerving_calm` | `general` | `min_discipline_maneuvers` (`discipline: 'diamond_mind', minCount: 1`), `concentration` 1 | Use Concentration in place of Intimidate/duel of wills (`grantedTags: ['tob:unnerving_calm']`) |
| | `white_raven_defense` | `general` | `min_discipline_maneuvers` (`discipline: 'white_raven', minCount: 1`) | Adjacent allies gain `+1` AC while in White Raven stance (`grantedTags: ['tob:white_raven_defense']`) |
| **Fortune's Friend Luck Pool (7)** | `better_lucky_than_good` | `general`, tag `feat_category:luck` | `min_character_level: 6`, `min_feat_count` (`featTag: 'feat_category:luck', minCount: 2`) | `+1` luck reroll/day (`luck_rerolls` pool); turn natural 1 attack into natural 20 |
| | `victors_luck` | `general`, tag `feat_category:luck` | `min_character_level: 6` | `+1` luck reroll/day; reroll crit confirmation roll |
| | `tempting_fate` | `general`, tag `feat_category:luck` | `min_character_level: 6` | `+1` luck reroll/day; stabilize at `-9 HP` instead of dying |
| | `unbelievable_luck` | `general`, tag `feat_category:luck` | None | `+2` luck rerolls/day; `+2` luck bonus to lowest base saving throw |
| | `survivors_luck` | `general`, tag `feat_category:luck` | `min_character_level: 6` | `+1` luck reroll/day; reroll saving throw |
| | `good_karma` | `general`, tag `feat_category:luck` | `min_character_level: 3` | `+1` luck reroll/day; redirect adjacent ally's attack to self |
| | `healers_luck` | `general`, tag `feat_category:luck` | None | `+1` luck reroll/day; reroll healing spell/effect roll |
| **Core MoI Incarnum Feats (5)** | `azure_toughness` | `incarnum` | `min_ability: con 13` | `+1` essentia pool (`essentia_pool`); `+3` HP per invested essentia (`grantedTags: ['incarnum:azure_toughness']`) |
| | `bonus_essentia` | `incarnum` | `min_ability: con 13`, `min_character_level: 6` | `+1` essentia pool (or `+2` if actor has `meldshaper` tag) |
| | `cobalt_power` | `incarnum` | `min_ability: str 13`, `min_ability: con 13`, `power_attack` | `+1` essentia pool; `+1` Power Attack dmg & bull rush/overrun/sunder per essentia |
| | `midnight_dodge` | `incarnum` | `min_ability: dex 13`, `min_ability: con 13` | `+1` essentia pool; `+1` dodge AC vs designated opponent per essentia (counts as Dodge) |
| | `cobalt_charge` | `incarnum` | `min_ability: con 13` | `+1` essentia pool; `+1` charge attack & damage per invested essentia |

### 12.2 All `4` Lv1 Starter ToB Maneuvers/Stances (`public/data/rulesets/dnd35e/maneuvers/*.json`)

| Maneuver ID | Discipline | Kind | Level | Action | Core Mechanics |
| :--- | :--- | :--- | :-: | :--- | :--- |
| `punishing_stance` | `iron_heart` | `stance` | 1 | `swift` | `+1d6` bonus melee weapon damage, `-2` AC while active (unblocks `ironheart_aura`) |
| `sapphire_nightmare_blade` | `diamond_mind` | `strike` | 1 | `standard` | Concentration vs AC -> target flat-footed + `+1d6` bonus damage (unblocks `unnerving_calm`) |
| `mighty_throw` | `setting_sun` | `strike` | 1 | `standard` | Touch attack + opposed trip (`+4` bonus), throws foe 10ft prone |
| `wolf_fang_strike` | `tiger_claw` | `strike` | 1 | `standard` | Attack with two weapons (`-2` penalty each) as a single standard action (unblocks `tiger_blooded`) |

### 12.3 All `11` Base Classes (`public/data/rulesets/dnd35e/classes/*.json`)

1. **`archivist` (HoH):** d6, `half` BAB, `good` Fort/Will, `4+Int` skills, Any alignment, Simple + Light/Medium armor (no shields). Divine `spellbook_scribed`, `spellListAliasIds: ["cleric"]`, **`castingKeyAbility: "int"`** (save DCs & max level), **`bonusSlotsAbility: "wis"`** (bonus spells/day — HoH RAW). Features: `scribe_scroll` (Lv1 auto-grant), `dark_knowledge` (`3+floor(lv/3)/day` scaling pool: Tactics Lv1, Puissance Lv5, Foe Lv8, Dread Secret Lv11, Foreknowledge Lv14), `lore_mastery` (`+2` Decipher Script & Know[religion]/Know[planes], Lv2/7/13/17), `still_mind` (`+2` vs enchantment Lv4), `archivist_bonus_feat` (Lv10 & Lv20: `bonusFeatPool` of Metamagic/Skill Focus[Know]/Still Mind/Extra Turning with `bonusFeatPoolIgnorePrerequisites: false`).
2. **`beguiler` (PHB II):** d6, `half` BAB, `good` Will, `6+Int` skills, Any alignment, Simple + `hand_crossbow`/`rapier`/`shortbow`/`short_sword`, Light armor. Arcane **`spontaneous_full_list`** (`castingKeyAbility: "int"`, `52` tagged spells in `222C-3c`). Features: `armored_mage_light` (`ignore_asf_light_armor`), `trapfinding`, `cloaked_casting` (Lv2 `+1` DC, Lv8 `+2` vs SR, Lv14 `+2` DC, Lv20 auto-overcome SR vs Dex-denied targets), `surprise_casting` (Lv2/6), `advanced_learning` (Lv3/7/11/15/19), `silent_spell` (Lv5 auto-grant), `still_spell` (Lv10 auto-grant).
3. **`duskblade` (PHB II):** d8, `full` BAB, `good` Fort/Will, `2+Int` skills, Any alignment, Simple + Martial, Light/Medium/Heavy armor + Shields (incl. heavy at Lv7). Arcane `spontaneous_known` (`castingKeyAbility: "int"`, `37` tagged spells in `222C-3c`). Features: `armored_mage_light` (Lv1, `ignore_asf_light_armor` + `ignore_asf_light_shield`), `arcane_attunement` (`3+Int/day` SLA pool), `combat_casting` (Lv2 auto-grant), `arcane_channeling` (Lv3 `channelSpellProfile` `dischargeMode: 'next_hit'`), `armored_mage_medium` (Lv4 `ignore_asf_medium_armor`), `quick_cast` (Lv5/10/15/20 `1..4/day` swift-cast pool), `spell_power` (Lv6/11/16/18 `+2..+5` vs SR after melee hit), `armored_mage_heavy_shield` (Lv7 `ignore_asf_heavy_shield`), `arcane_channeling_full_attack` (Lv13 `channelSpellProfile` `dischargeMode: 'all_hits_this_round'`).
4. **`favoredsoul` (CD):** d8, `three_quarters` BAB, `good` Fort/Ref/Will, `2+Int` skills, Any alignment, Simple + Deity's Favored Weapon, Light/Medium armor + Shields. Divine `spontaneous_known`, `spellListAliasIds: ["cleric"]`, **`castingKeyAbility: "cha"`** (bonus slots & max level), **`saveDcAbility: "wis"`** (save DCs). Features: `deitys_weapon_focus` (Lv3, uses `choiceGrant: 'deity_weapon_focus'`), `energy_resistance_10` (Lv5/10/15), `deitys_weapon_specialization` (Lv12, ignores Fighter 4), `favored_soul_wings` (Lv17, `fly: 60`), `favored_soul_dr` (Lv20, DR `10/cold_iron` or `10/silver` by alignment).
5. **`incarnate` (MoI):** d6, `half` BAB, `good` Fort/Will, `2+Int` skills, `allowedAlignments: ["NG","LN","CN","NE"]`, Simple, Light/Medium armor + Shields. `meldshaperProfile` (`governingAbility: "con"`, `2..9` soulmelds, `1..26` essentia, `1..5` chakra binds unlocking `crown` Lv2, `feet`/`hands` Lv4, `arms`/`brow`/`shoulders` Lv9, `throat`/`waist` Lv14, `heart` Lv16, `soul` Lv19). Features: `aura_alignment`, `detect_opposition`, `incarnum_radiance` (Lv3/8/13/18 `1..4/day`), `expanded_soulmeld_capacity` (Lv3/15 `+1`/`+2`), `rapid_meldshaping` (Lv5/11/17), `share_incarnum_radiance` (Lv7), `perfect_meldshaper` (Lv20), `true_incarnation` (Lv20 `type:outsider`).
6. **`jesterbase` (DC):** d6, `three_quarters` BAB, `good` Ref/Will, `6+Int` skills, `allowedAlignments: ["NG","CG","N","CN","NE","CE"]`, Simple + `whip`/`sap`/`rapier`/`shortbow`/`short_sword`, No armor. Arcane `spontaneous_known` (`castingKeyAbility: "cha"`, `51` tagged spells in `222C-3c`). Features: `jesters_performance` (`level/day` pool: Inspire Courage Lv1, Fascinate Lv1, Buffoonery Lv3, Taunt Lv6, Scathing Wit Lv9, Vicious Lampoon Lv12), `jesters_audacity` (`+Cha` AC unarmored/no shield via `valueFormula` + `selfTags: ['armor:none','shield:none']`), `deflect_arrows` (Lv2 auto-grant), `evasion` (Lv7), `snatch_arrows` (Lv10 auto-grant).
7. **`mystic` (DLCS):** d8, `three_quarters` BAB, `good` Will, `2+Int` skills, Any alignment, Simple, Light/Medium armor + Shields (no tower). Divine `spontaneous_known`, `castingKeyAbility: "wis"`, `spellListAliasIds: ["cleric"]`, **`addsDomainSpellsToKnown: true`**, `grantsDomainCount: 1`. Features: `mystic_domain` (Lv1, grants 1 domain power + domain spells added to `knownSpellIds`).
8. **`soulborn` (MoI):** d10, `full` BAB, `good` Fort, `2+Int` skills, `allowedAlignments: ["LG","CG","LE","CE"]`, Simple + Martial, Light/Medium/Heavy armor + Shields. `meldshaperProfile` (`governingAbility: "con"`, **Lv1–3 zero rows**, Lv4–20 `1..5` soulmelds, `1..10` essentia, `0..3` binds `crown`/`feet`/`hands` Lv8, `arms`/`brow`/`shoulders` Lv14, `throat`/`waist` Lv18). Features: `aura_alignment`, `smite_opposition` (Lv1/5/10/15/20 `1..5/day`), `incarnum_defense` (Lv2 alignment-keyed immunity), **`bonus_incarnum_feat`** (Lv3/7/11, `bonusFeatAllowedCategories: ['incarnum']`, `bonusFeatPoolIgnorePrerequisites: false`), **`share_incarnum_defense`** (Lv9/13/17 per `Soulborn.md`), `timeless_body` (Lv17).
9. **`swordsage` (ToB):** d8, `three_quarters` BAB, `good` Ref/Will, `6+Int` skills (`(6+Int)x4` Lv1 RAW), Any alignment, Simple + Martial (light melee), Light armor (no shields). Initiator `tacticalDeckPolicy` (`refreshPolicy: 'action_recovery'`, 6 disciplines: `desert_wind`, `diamond_mind`, `setting_sun`, `shadow_hand`, `stone_dragon`, `tiger_claw`, Lv1 `6` known / `4` readied / `1` stance -> Lv20 `25` known / `12` readied / `6` stances). Features: `quick_to_act` (`+1..+5` initiative at Lv1/5/10/15/20), `discipline_focus_weapon_focus` (Lv1), `swordsage_ac_bonus` (Lv2 `+Wis` AC in light/no armor, no shield), `discipline_focus_insightful_strike` (Lv4/12 `+Wis` strike damage), `sense_magic` (Lv7), `discipline_focus_defensive_stance` (Lv8/16 `+2` saves in discipline stance), `evasion` (Lv9), `improved_evasion` (Lv17), `dual_boost` (Lv20 `3/day`).
10. **`warblade` (ToB):** d12, `full` BAB, `good` Fort, `4+Int` skills, Any alignment, Simple + Martial, Light/Medium armor + Shields (no tower). Initiator `tacticalDeckPolicy` (`refreshPolicy: 'action_recovery'`, 5 disciplines: `diamond_mind`, `iron_heart`, `stone_dragon`, `tiger_claw`, `white_raven`, Lv1 `3` known / `3` readied / `1` stance -> Lv20 `13` known / `7` readied / `4` stances). Features: `battle_clarity` (Lv1 `+Int` Reflex not flat-footed), **`weapon_aptitude`** (Lv1 + Lv3 `effectiveClassLevelContribution: { targetClassId: 'fighter', offset: -2, minClassLevel: 3 }`), `uncanny_dodge` (Lv2), `battle_ardor` (Lv3 `+Int` crit confirm), `warblade_bonus_feat` (Lv5/9/13/17: full 19-feat Warblade list with `bonusFeatPoolIgnorePrerequisites: false`), `improved_uncanny_dodge` (Lv6), `battle_cunning` (Lv7 `+Int` dmg vs flat-footed/flanked), `battle_skill` (Lv11 `+Int` opposed checks), `battle_mastery` (Lv15 `+Int` AoO atk/dmg), `stance_mastery` (Lv20 two simultaneous stances).
11. **`warmage` (CArc):** d6, `half` BAB, `good` Will, `2+Int` skills, Any alignment, Simple, Light armor + Light shields (Medium armor Lv8). Arcane **`spontaneous_full_list`** (`castingKeyAbility: "cha"`, `50` tagged spells in `222C-3c`). Features: `armored_mage_light` (Lv1 `ignore_asf_light_armor` + `ignore_asf_light_shield`), **`warmage_edge`** (Lv1 `target: 'spell_damage'`, `valueFormula: { kind: 'ability_modifier', ability: 'int', minZero: true }`), `advanced_learning` (Lv3/6/11/16), `sudden_empower` (Lv7 auto-grant), `armored_mage_medium` (Lv8 `ignore_asf_medium_armor`), `sudden_enlarge` (Lv10 auto-grant), `sudden_widen` (Lv15 auto-grant), `sudden_maximize` (Lv20 auto-grant).

### 12.4 All `11` Prestige Classes (`public/data/rulesets/dnd35e/classes/*.json`)

12. **`archmage` (5 lvls, DMG/SRD):** d4, `half` BAB, `good` Will, `2+Int`, `5/5` `+1` arcane CL (`advancesSpellcasting: { tradition: 'arcane', levels: [1,2,3,4,5] }`). **Prereq AST:** `knowledge_arcana` 15, `spellcraft` 15, `has_feat: 'skill_focus:spellcraft'`, `min_feat_count` (`distinctTargetsForFeatId: 'spell_focus', minCount: 2`), `min_spell_level` (`tradition: 'arcane', minSpellLevel: 7`), `min_spell_level` (`tradition: 'arcane', minSpellLevel: 5, minDistinctSchools: 5`). **Features:** `high_arcana` (Lv1–5, permanent slot sacrifice tracked via `sacrificedSpellSlotsByClass`: Spell Power `+1` CL, Arcane Reach 30/60ft, Mastery of Elements/Shaping/Counterspelling, Arcane Fire, SLA).
13. **`forestreeve` (5 lvls, CC):** d10, `full` BAB, `good` Ref, `4+Int`. **Prereq AST:** `min_bab: 5`, `knowledge_nature` 2, `listen` 4, `spot` 4, `survival` 6, `has_feat: 'endurance'`, `has_feat: 'track'`. **Features:** `earths_defender` (Lv1/3/5 `+1/+2/+3` weapon enhancement pool), `fast_movement` (Lv1 `+10ft`), `natures_rejuvenation` (Lv2/4/5 `1..3/day` healing pool), `woodland_stride` (Lv2), `swift_tracker` (Lv3), `camouflage` (Lv4), `whispers_of_the_forest` (Lv5).
14. **`fortunesfriend` (5 lvls, CSc):** d6, `half` BAB, `good` Ref, `6+Int`, `2/5` `+1` any casting (`levels: [2, 4]`). **Prereq AST:** `min_bab: 3`, `min_skill_count_at_ranks` (`skillPrefix: '', minRanks: 8, minCount: 1`), `has_tag: 'feat_category:luck'`. **Features:** `easy_luck` (Lv1), `extra_fortune` (Lv1/3/5 `+1/+2/+3` `luck_rerolls` pool), `more_luck_than_skill` (Lv1), `bonus_luck_feat` (Lv2/4, `bonusFeatAllowedTags: ['feat_category:luck']`, `bonusFeatPoolIgnorePrerequisites: false`), `fortunes_favorite` (Lv3), `lucky_strike` (Lv5).
15. **`jobber` (5 lvls, DrMag):** d6, `three_quarters` BAB, `good` Ref/Will, `6+Int`. **Prereq AST:** `race_in` (all Halfling variants), `min_bab: 3`, `appraise` 4, `diplomacy` 6, `gather_information` 4, `has_feat: 'alertness'`, `has_tag: 'trait:literate'`. **Features:** `favored_mark` (Lv1/3/5 `+2/+4/+6`), `friendly_smile` (Lv1 `+5` Diplomacy), `sneak_attack` (Lv2/4 `+1d6/+2d6` `sneak_attack_dice` pool), `hide_in_plain_sight` (Lv3), `fast_friend` (Lv3), `detect_wealth` (Lv4), `seal_the_deal` (Lv5).
16. **`legendarydreadnought` (10 lvls, Epic/SRD):** d12, **`0` BAB / `0` saves** (accrues SRD Epic Attack/Save via `progression.ts`!), `2+Int`. **Prereq AST:** **`min_bab: 23`**, `intimidate` 15, `combat_reflexes`, `great_cleave`, `improved_bull_rush`, `improved_critical`. **Features:** `unstoppable` (Lv1/6 `1..2/day` `+20` attack/str/break), `unmovable` (Lv2/7 `1..2/day` `+20` resist bull rush/trip/grapple), `shrug_off_punishment` (Lv3/8 `+12` HP each via `hp` stacking modifier), `thick_skinned` (Lv4/9 DR `3/-` with `stackWithSameTypeGroup: 'thick_skinned'`), `legendary_dreadnought_bonus_feat` (Lv5/10: full 14-feat Epic pool with `bonusFeatPoolIgnorePrerequisites: false`).
17. **`mamluk` (10 lvls, DrMag):** d12, `full` BAB, `good` Fort, `2+Int`. **Prereq AST:** `alignment_in: ['LG','LN','LE']`, `min_bab: 5`, `min_base_save` (`fort >= 4`), `knowledge_history` 4, `survival` 4, `great_fortitude`, `toughness`. **Features:** `hardened` (Lv1: `ignore_medium_armor_speed_penalty` + heat resistance), `authority` (Lv2 `+2` Intimidate/Diplomacy), `endurance` (Lv3 auto-grant), `rally` (Lv3/6/9 `+1/+2/+3` morale aura), `iron_focus` (Lv4 `+4` vs fear), `toughness` (Lv5 auto-grant stacking), `zealot` (Lv6 `+2` vs mind/sleep/paralysis/stun/death), `war_hardened` (Lv7 `trait:unencumbered_speed`), `diehard` (Lv8 auto-grant), `desert_survivor` (Lv9), `fanaticism` (Lv10 DR `2/-`).
18. **`orderofthebowinitiate` (10 lvls, CW):** d8, `full` BAB, `good` Ref/Will, `2+Int`. **Prereq AST:** `min_bab: 5`, `craft_bowmaking` 5, `knowledge_religion` 2, `point_blank_shot`, `precise_shot`, `rapid_shot`, `has_feat` (`weapon_focus`, `targetIdsAny: ['longbow','shortbow','composite_longbow','composite_shortbow']`). **Features:** **`ranged_precision`** (Lv1/3/5/7/9 `+1d8..+5d8` `ranged_precision_dice` pool), **`close_combat_shot`** (Lv2 `ruleKey: 'no_provoke_ranged_aoo'`), `greater_weapon_focus` (Lv4 bow auto-grant), **`sharp_shooting`** (Lv6 auto-grant), **`extended_precision`** (Lv10 `ruleKey: 'ranged_precision_range_ft', value: 60`).
19. **`ronin` (10 lvls, CW):** d10, `full` BAB, `good` Fort, `2+Int`. **Prereq AST:** `alignment_in: ['NG','CG','N','CN','NE','CE']`, `min_bab: 6`, `has_feat: 'exotic_weapon_proficiency:bastard_sword'`. **Features:** `infamy` (Lv1 `-4` Cha checks vs lawful authority), `sneak_attack` (Lv1/4/7/10 `+1d6..+4d6` `sneak_attack_dice`), `banzai_charge` (Lv2 trade AC up to BAB for melee damage on charge), `ronin_bonus_feat` (Lv5/9: 12-feat archery/mounted pool with `bonusFeatPoolIgnorePrerequisites: false`), `ex_samurai_recovery` (Lv1 note).
20. **`skullclanhunter` (10 lvls, MH):** **d6** (doc RAW), `three_quarters` BAB, `good` Ref/Will, `6+Int`. **Prereq AST:** `alignment_in: ['LG','NG','CG']`, `knowledge_religion` 8, `has_tag: 'special_attack:turn_undead'`, **`min_scaling_pool`** (`poolId: 'sneak_attack_dice', minValue: 2`). **Features:** `track_undead` (Lv1), **`divine_strike`** (Lv2 `grantedTags: ['sneak_bypass_crit_immune:type:undead']`), `immunity_undead_fear` (Lv3), `sneak_attack` (Lv3/6/9 `+1d6..+3d6` `sneak_attack_dice`), `immunity_disease` (Lv4), `protection_from_evil` (Lv4 `+2` deflection AC / `+2` saves vs `alignment:evil`), **`sword_of_light`** (Lv5 `grantedTags: ['weapon_bypass:good','weapon_bypass:silver','weapon_bypass:magic']`), `immunity_paralysis` (Lv7), `immunity_ability_damage_drain` (Lv8), **`sword_of_darkness`** (Lv9 `grantedTags: ['weapon_bypass:ghost_touch']`), `immunity_energy_drain` (Lv10).
21. **`urbansavant` (10 lvls, City):** d6, `half` BAB, `good` Ref/Will, `4+Int`, `9/10` `+1` arcane CL (`levels: [1,2,3,4,5,6,7,8,9]`). **Prereq AST:** `has_feat: 'favored'`, `or([has_tag: 'feature:bardic_knowledge', min_skill: knowledge_history 2])`, `or` of (Know[dung] 8 + local 2 + nature 2, OR local 8 + dung 2 + nature 2, OR nature 8 + dung 2 + local 2). **Features:** `armored_mage_light` (Lv1 `ignore_asf_light_armor`), `urban_savvy` (Lv1/3/5/7/9 Strengths/Weaknesses/Methods/`+1d6..+3d6`/True Nature), `urban_empathy` (Lv2), `continuing_education` (Lv2/6/10 `+1/+2/+3` Knowledge checks), `eyes_of_the_city` (Lv4 low-light vision), `pierce_deception` (Lv8).
22. **`wonderworker` (3 lvls, BoED):** **d6** (doc RAW), `half` BAB, `good` Will, `4+Int`. **Prereq AST:** `alignment_in: ['LG','NG','CG']`, `min_base_save` (`will >= 5`), `min_feat_count` (`featCategory: 'exalted', minCount: 2`), `or([has_feat: 'servant_of_the_heavens', has_feat: 'knight_of_stars', has_feat: 'favored_of_the_companions'])`, `or([min_spell_level: any 3, min_manifester_level: 5])`. **Features:** `bonus_exalted_feat` (Lv1/2/3 `bonusFeatAllowedCategories: ['exalted']`, `bonusFeatPoolIgnorePrerequisites: false`), **`wonderworker_bonus_spells`** (Lv1/2/3 `+1/+2/+1` Arcane or `+2/+3/+2` Divine slots/day via `bonusSpellSlotsByClass` without `+1` CL).

### 12.5 All `47` Unearthed Arcana Variant Races (`public/data/rulesets/dnd35e/races/*.json`)

- **Elemental Variants (`10` — `unearthed-elemental-variants.md`):**
  - *Air (`2`):* `air_gnome` (`+2 Dex, -2 Con`, `Breathless`, `+1` atk vs Earth, `-2` saves vs Earth, `+2` vs Air, `subtype:air`), `air_goblin` (`+4 Dex, -2 Str, -2 Con, -2 Cha`, `Breathless`, `subtype:air`).
  - *Earth (`2`):* `earth_dwarf` (`+2 Str, +2 Con, -2 Dex, -2 Cha`, `subtype:earth`, `+1` atk vs Air, `-2` saves vs Air, `+2` Stability on ground), `earth_kobold` (`+2 Con, -2 Str, -2 Dex`, `subtype:earth`, `+2` Craft[stoneworking]/Search).
  - *Fire (`3`):* `fire_elf` (`+2 Dex, +2 Int, -2 Con, -2 Cha`, `Fire Resistance 5`, `+1` atk vs Water, `-2` saves vs Water), `fire_half_elf` (`+1` atk vs Water, `+2` saves vs Fire, `-2` saves vs Cold; UA p.17 no full Fire subtype), `fire_hobgoblin` (`+2 Dex, +2 Con, -2 Cha`, `Fire Resistance 5`, `+1` atk vs Water).
  - *Water (`3`):* `water_half_orc` (`+2 Str, +2 Con, -2 Int, -2 Cha`, swim `30ft`, `+1` atk vs Fire, `-2` saves vs Fire; UA p.18 no full Water subtype), `water_halfling` (`+2 Dex, +2 Con, -2 Str`, swim `20ft`, `subtype:water`), `water_orc` (`+4 Str, +2 Con, -2 Int, -2 Wis, -2 Cha`, swim `30ft`, `subtype:water`).
- **Environmental Variants (`37` — `unearthed-environmental-variants.md`):**
  - *Aquatic (`10`):* `aquatic_dwarf`, **`ua_aquatic_elf`** (confirmed ID: **no gills**, **no Aquatic subtype**, swim `30ft` = land speed, `Hold Breath`, surface-elf weapon profs), `aquatic_gnome`, `aquatic_goblin`, `aquatic_half_elf`, `aquatic_half_orc`, `aquatic_halfling`, `aquatic_human`, `aquatic_kobold`, `aquatic_orc` — each inheriting its base race chassis with UA p.10–11 swim speeds, `Hold Breath`/Aquatic traits, and skill swaps (`Swim` / `Survival`).
  - *Arctic (`9`, no human):* `arctic_dwarf`, `arctic_elf`, `arctic_gnome`, `arctic_goblin`, `arctic_half_elf`, `arctic_half_orc`, `arctic_halfling`, `arctic_kobold`, `arctic_orc` — UA p.11–12 ability shifts (`+2 Con` / `-2 Cha` or base swaps) + `+4` Fortitude vs cold (`Cold Endurance` racial trait) + arctic skill/weapon swaps.
  - *Desert (`9`, no human):* `desert_dwarf`, `desert_elf`, `desert_gnome`, `desert_goblin`, `desert_half_elf`, `desert_half_orc` (grants `run` bonus feat), `desert_halfling`, `desert_kobold`, `desert_orc` (grants `endurance` bonus feat) — UA p.12–14 ability shifts + `+4` Fortitude vs hot environments (`Heat Endurance` racial trait).
  - *Jungle (`9`, no human):* `jungle_dwarf`, `jungle_elf`, `jungle_gnome`, `jungle_goblin` (`climb: 20ft`, Dex to Climb), `jungle_half_elf`, `jungle_half_orc`, `jungle_halfling` (`Poison Use` trait), `jungle_kobold`, `jungle_orc` — UA p.14–16 jungle skill/weapon/trait swaps.

### 12.6 `222C-3c` Spell-List `levelByClass` Tagging & `audit/rules.jsonl:223` Patch

- **Spell-List Tagging (`190` deterministic additions across existing `public/data/rulesets/dnd35e/spells/*.json`):**
  - `beguiler`: **`52`** matched spells (`0..9`), `warmage`: **`50`** matched spells (`0..9`), `duskblade`: **`37`** matched spells (`0..5`, including `Bigby's Clenched Fist -> clenched_fist`), `jesterbase`: **`51`** matched spells (`0..6`).
  - Preserve all existing keys, indentation, and formatting in every modified spell JSON; validate every modified file via `DnD35SpellDefinitionSchema` and `run-validator.ts`.
- **Audit Ledger Patch (`docs/dnd35e/corpus/catalogue/audit/rules.jsonl:223`):**
  - Replace `"only the 16 variant-race JSON files are missing"` with `"only the 10 elemental variant-race JSON files are missing"`, then run `bun run scripts/validate-audit-catalogue.ts` to confirm `0` errors.

---

## 13. Cascading Effects, Dependency Direction, `<300L` Sharding & SSOT Sync

- **Downward Dependencies (`lint:arch`):** All TypeScript edits stay strictly inside `src/rulesets/dnd35e/` (zero Tier-1 Console edits, zero upward imports).
- **Save-Schema Compatibility:** Every new field on `DnD35ClassSpellbookState` (`saveDcAbility`, `bonusSlotsAbility`, `sacrificedSlotsByLevel`, `bonusSlotsByLevel`) and `DnD35CharacterLevelRecord` (`sacrificedSpellSlotsByClass`, `bonusSpellSlotsByClass`) is strictly optional and JSON-serializable — existing saves load with zero migration breakage.
- **ID Registry Sharding (`<300L` ESLint rule — Pass 2 Catch!):**
  - `src/rulesets/dnd35e/system_content_files.ts` is currently **`279` lines** — adding `+22` classes + `+4` maneuvers directly would exceed `300` lines!
  - **Fix:** Extract `CLASS_IDS` into **`src/rulesets/dnd35e/system_content_class_ids.ts`** (`~65` lines) and import it in `system_content_files.ts` (`~238` lines), mirroring `system_content_feat_ids.ts` and `system_content_world_ids.ts`.
  - `RACE_IDS` (`system_content_world_ids.ts`): `146 -> ~194L` (`<300L`).
  - `FEAT_IDS` (`system_content_feat_ids_{a_to_g,h_to_q,r_to_z}.ts`): `96/121/122L` + `38` IDs distributed alphabetically (`~110/134/135L`, all `<300L`).
  - `MANEUVER_IDS` (`system_content_files.ts`): `+4` IDs (`15 -> 19`).
- **SSOT & Validator Parity:** Add `src/rulesets/dnd35e/system_content_class_ids.ts` to `docs/ssot/ssot_dnd35e.json` and regenerate `docs/SSOT_DND35E.md` via `bun scripts/map-codebase.ts` in Phase 4; confirm `0` SSOT & `run-validator.ts` parity errors.

---

## 14. Ordered Execution Steps (`222C-3a` → `222C-3d`)

1. **Step 1 (`222C-3a`) — Tier-2 Cartridge SPOC Extensions:**
   - `protocol_keys.constants.ts`: ASF keys, `IgnoreMediumArmorSpeedPenalty`, `NoRangedAoo`, `HalveCoverAcBonus`, `RangedPrecisionRangeFt`, `SneakBypassCritImmunePrefix`.
   - `progression.ts` + `cartridge/dnd35e_ranged_adapter.ts:245`: `computeEpicAttackBonus`, `computeEpicSaveBonus`, `remainingPreEpicHd = 20` guard in `aggregateProgressionChassis`, SPOC `getIterativeBabSequence(totalBab).length`.
   - `prerequisite_types.ts`, `prerequisites.ts`, `prerequisite_schema.types.ts`, `prerequisite_validator.ts`, `builder_prereq_context.ts`, `builder_levelup_prereq_context.ts`, `builder_prereq_helpers.ts`: `min_feat_count` generalization, `min_spell_level.minDistinctSchools`, `min_scaling_pool`, `effectiveClassLevelContribution`, `countFeatsByCategoryAndTag`, Epic caster clamping, `'spontaneous_full_list'`, `spellListAliasIds`.
   - `dnd35e.types.ts`, `dnd35e_system.types.ts`, `effect_system.types.ts`, `builder_core.ts`: schema & interface additions (`exactOptionalPropertyTypes` compliant).
   - `ledger_features_spells.ts`, `builder_spell_eligibility.ts`, `builder_spells.ts`, `spellbook_slots.ts`, `spellcasting.ts`, `spell_cast_helpers.ts`, `spell_cast_effects.ts`, `spell_cast_resolver.ts`, `ui/dnd35e_quickcast_model.ts`, `cartridge/dnd35e_lifecycle_adapter.ts`, `magic/channel_spell.ts`, `combat/lethal_interception.ts`: dual-ability slots/DCs across all 6 sites, `'spontaneous_full_list'` + `Advanced Learning`, `Mystic` domain-known, `High Arcana` & `Wonderworker` slot ledgers, `Armored Mage` ASF, and `Warmage Edge` `spell_damage`.
   - `builder_feats.ts`, `combat_acf_riders.ts`, `strike_on_hit_damage.ts`, `cartridge/dnd35e_ranged_adapter.ts`, `cartridge/action_budget_hydration.ts`: bonus-feat prereqs/tags/categories, `Divine Strike` bypass, `Ranged Precision` / `Sharp-Shooting` / `Close Combat Shot`, and `Mamluk` medium-armor speed.
2. **Step 2 (`222C-3b` Part 1) — `38` Supporting Feats + `4` ToB Maneuvers + `audit/rules.jsonl:223` Patch:**
   - Author all `38` feat JSONs & register in `system_content_feat_ids_{a_to_g,h_to_q,r_to_z}.ts`.
   - Author all `4` starter ToB maneuvers/stances & register in `system_content_files.ts`.
   - Patch `docs/dnd35e/corpus/catalogue/audit/rules.jsonl:223` (`"16"` → `"10"`).
3. **Step 3 (`222C-3b` Part 2) — `22` Classes (`11` Base + `11` Prestige) & `47` UA Variant Races:**
   - Extract `CLASS_IDS` to `src/rulesets/dnd35e/system_content_class_ids.ts`, author all `22` class JSONs, and register them.
   - Author all `47` UA variant race JSONs (`10` elemental + `37` environmental incl. `ua_aquatic_elf`) and register in `RACE_IDS` (`system_content_world_ids.ts`).
4. **Step 4 (`222C-3c`) — Class Spell-List `levelByClass` Tagging (`spells/*.json`):**
   - Deterministically tag `52` `beguiler`, `50` `warmage`, `37` `duskblade`, and `51` `jesterbase` spell JSONs (`190` total additions).
5. **Step 5 (`222C-3d` & Phase 4) — Live-Pipeline Tests, 8-Stage `./verify.sh`, SSOT & Milestone Sync:**
   - Write the 3 test suites (§15), update `docs/ssot/ssot_dnd35e.json` + run `bun scripts/map-codebase.ts`, run `./verify.sh` + `bun run scripts/validate-audit-catalogue.ts`, and check off Wave `222C-3` in `docs/MILESTONES.md`.

---

## 15. Authentic Live-Pipeline Test Matrix (`tests/dnd35e/`)

Module-cached `getDnD35SystemContent()` once per file; zero synthetic `DnD35EntityData` shortcut blobs:

1. **`tests/dnd35e/m222c3_base_classes.test.ts`:**
   - **`Archivist`:** Live creation + level-up verifying Cleric-aliased divine spellbook, `Int 18` -> DC `14+lvl` & casts Lv1–4, `Wis 12` -> only `+1` Lv1 bonus slot (NOT `+1` Lv1–4 from Int!), `Scribe Scroll` auto-grant, Lv10 bonus feat prereq enforcement.
   - **`Beguiler` & `Warmage`:** `'spontaneous_full_list'` auto-populating all `52` / `50` tagged spells at appropriate levels + `Advanced Learning` off-list spell retained across rebuilds; `Armored Mage` 0% ASF in light/medium armor & light shield (but tower shield still applies ASF); `Warmage Edge` adding `+Int` once on live `executeDnD35eSpellCast` HP damage (0 bonus on non-HP spells).
   - **`Duskblade`:** `37`-spell list; progressive `Armored Mage` (`light` Lv1 -> `medium` Lv4 -> `heavy_shield` Lv7); live `channelSpellIntoWeapon` (`next_hit` at Lv3, `all_hits_this_round` at Lv13).
   - **`Favored Soul`:** `Cha 18` grants Lv1–4 bonus slots & enables casting while `Wis 12` (`+1`) drives Save DC (`10 + lvl + 1`) across `computeClassLevelSlotSummaries` AND live `executeDnD35eSpellCast`.
   - **`Mystic`:** `addsDomainSpellsToKnown` adds selected domain spells directly to `knownSpellIds` (`spontaneous_known`).
   - **`Incarnate` & `Soulborn`:** Rejects non-matching alignments (`LG` Incarnate rejected; `N` Soulborn rejected), accepts valid subsets; `meldshaperProfile` active from Lv1 (Incarnate) vs Lv4 (Soulborn, zero at Lv1–3); Soulborn Lv3/7/11 picks from the 5 new MoI Incarnum feats with prereq enforcement.
   - **`Swordsage`, `Warblade` & `Jester`:** `action_recovery` decks across all 9 disciplines (exercising the 4 new starter maneuvers); `Swordsage` `(6+Int)x4` Lv1 skills + `+Wis` AC in light armor; `Warblade` `Weapon Aptitude` qualifying for `Weapon Specialization` at Warblade 6 (`6 - 2 = 4` Fighter) & Lv5 bonus feat enforcing `ironheart_aura` / `unnerving_calm` prereqs; `Jester` `Jester's Audacity` + `51`-spell list.
2. **`tests/dnd35e/m222c3_prestige_classes_epic.test.ts`:**
   - **`Legendary Dreadnought` (Epic):** Fighter 20 (`BAB +20`, `4` iteratives) → Lv21 (`BAB +21`, `Epic Save +0`) → Lv22 (`+21`, `Epic Save +1`) → Lv25 (`BAB +23`, `Epic Save +2`, **still `4` iteratives** in both melee & ranged!) → unlocks `Legendary Dreadnought` Lv1..10, stacking `Thick Skinned` DR `6/-` & `Shrug off Punishment` `+24` HP, Lv5/10 Epic Bonus Feats enforcing prereqs.
   - **`Archmage`:** Rejects wizard with 1 `Spell Focus` or <5 schools at 5th+; accepts valid wizard with 2 `Spell Focus` schools + 5th+ in 5 schools + 7th-lvl arcane; `High Arcana` permanently decrements `generalSlots` by `1`.
   - **`Wonderworker`:** **d6** HD, rejects 1 Exalted feat or missing patron feat, accepts any of `servant_of_the_heavens` / `knight_of_stars` / `favored_of_the_companions`, grants Lv1–3 Bonus Exalted Feats, applies `bonusSlotsByLevel` without advancing `effectiveCasterLevel`.
   - **`Skullclan Hunter`:** **d6** HD, requires `Turn Undead` + `Sneak Attack +2d6` (`min_scaling_pool`), live `Divine Strike` deals full Sneak Attack vs Undead (`resolvePrecisionDamageOnHit`), `Sword of Light` (`weapon_bypass:good/silver/magic`) & `Sword of Darkness` (`ghost_touch`).
   - **`Order of the Bow Initiate`:** Bow `Weapon Focus` gate; live `resolveDnD35eRangedAttack` applies `Ranged Precision` (`+1d8..+5d8` standard shot within `30ft`, `60ft` at Lv10 `Extended Precision`, blocked vs crit-immune or full-attack), `Sharp-Shooting` halves `+4` cover to `+2`, and `doesRangedAttackProvokeAoo` returns `false` with `Close Combat Shot`.
   - **`Fortune's Friend`, `Forest Reeve`, `Jobber`, `Mamluk`, `Ronin`, `Urban Savant`:** Entry gates (luck tag, Halfling + literate, Lawful + Fort +4, bastard sword, `favored` feat), `Mamluk` Lv1 medium-armor full speed + Lv7 heavy-armor full speed + stacking `Toughness`, `Ronin` bonus feat prereqs, `Urban Savant` Armored Mage light.
3. **`tests/dnd35e/m222c3_ua_variant_races.test.ts`:**
   - Live `applyCharacterCreationToPlayer` / `hydrateDnD35eActor` across all `47` UA variant races (`10` elemental + `37` environmental), asserting exact ability adjustments, speeds (swim/climb), `ua_aquatic_elf` (no Aquatic subtype, swim = land speed), `air_*` `Breathless`, `desert_orc` (`endurance`) & `desert_half_orc` (`run`), `arctic_*` / `desert_*` `+4` Fort traits, `jungle_goblin` (`climb: 20`), `jungle_halfling` (`Poison Use`), and `0` `run-validator.ts` errors.

---

## 16. Task-Specific Planning Considerations *(Self-Extending — 8 Pass-2 Resolved Traps)*

1. **Exhaustive Switch Parity on `PrerequisiteNode`:** Verified via `grep` across `src/rulesets/dnd35e/` that `prerequisites.ts` and `validation/prerequisite_validator.ts` are the ONLY exhaustive switches on `PrerequisiteNode['type']`; both are updated in Step 1.
2. **`exactOptionalPropertyTypes: true` Across New Optional Fields:** Every new optional field (`saveDcAbility`, `bonusSlotsAbility`, `sacrificedSlotsByLevel`, `bonusSlotsByLevel`, `allowedFeatTags`, `effectiveClassLevelContribution`, `featCountByCategory`, `featCountByTag`, `scalingPools`, `targetSelfTags`, `casterStatModifiers`) uses conditional spreads `...(x !== undefined ? { x } : {})` rather than assigning `undefined`.
3. **`spontaneous_full_list` + `Advanced Learning` Interaction:** `buildActorSpellbooksByClass` runs BOTH the full-list scan AND explicit `learnedSpellsByClass` / `learnedSpells` merges so `Beguiler` & `Warmage` off-list Advanced Learning spells persist across level-up rebuilds; `builder_spells.ts:82` treats `'spontaneous_full_list'` as non-manual-pick on normal levels.
4. **Epic Pre-Epic Double-Count & Ranged Iterative Guardrail:** `remainingPreEpicHd = 20` in `aggregateProgressionChassis` guarantees Fighter 20 / Barbarian 5 reaches exactly `+23` BAB (not `+28`) while leaving every `HD <= 20` track bit-for-bit invariant; replacing `dnd35e_ranged_adapter.ts:245` with `getIterativeBabSequence(totalBab).length` preserves `MAX_ITERATIVE_ATTACKS = 4` for Epic archers.
5. **All `6` `saveDcAbility` Call Sites Covered:** `spellbook_slots.ts`, `spell_cast_resolver.ts` (including `resolveCastPipeline`, `Smiting Spell`, & `Delayed Echo`), `ui/dnd35e_quickcast_model.ts`, `cartridge/dnd35e_lifecycle_adapter.ts`, `magic/channel_spell.ts`, and `combat/lethal_interception.ts` (caught in Pass 2).
6. **`system_content_files.ts` `<300L` Lint Guard:** File is `279L` today; extracting `CLASS_IDS` into `src/rulesets/dnd35e/system_content_class_ids.ts` keeps every registry file comfortably under `250L` and updates `docs/ssot/ssot_dnd35e.json` + `docs/SSOT_DND35E.md`.
7. **`Warmage Edge` Once-Per-Cast Guard & Non-HP Exclusion:** Tracking `appliedSpellDamageBonus` on `AppliedTargetSpellEffectsTracker` guarantees `Warmage Edge` adds `+Int` at most once per target per damaging HP spell (never to ability damage, healing, or multi-unit buffs).
8. **Weapon ID & Audit Ledger Hygiene:** Use disk-verified `short_sword` (not `shortsword`) on `Beguiler` & `Jester`, and verify `bun run scripts/validate-audit-catalogue.ts` exits `0` immediately after patching `docs/dnd35e/corpus/catalogue/audit/rules.jsonl:223` (`"16"` → `"10"`).


