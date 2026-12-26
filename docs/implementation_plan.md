# Milestone 242 — True Dragon Races Parity: Implementation Plan (Phase 2)

> **Status:** Awaiting User Approval before Phase 3 Coding.
> **Scope:** All 13 `creatureType: "dragon"` races (`dragon_{black,blue,green,red,white,brass,bronze,copper,gold,silver,iron,purple}.json`, `wyvern.json`), 7 new combat dragon SLA spells, Tier 1 `forced_flee` source-threat upgrade, Tier 2 SPOC consolidations (`resolveActiveProgressionTier`, `resolveWeightedSpellLoadout`, `frightfulPresence` aura projection, `innateCasterLevel` spellbook stacking, breath-weapon immunity gate + legacy `race.breathWeapon` eviction), `docs/MILESTONES.md` handoff sync, and full authentic live-pipeline tests.

---

## 1. Re-Evaluation of Generalizations Against Concrete Design

| Generalization / Primitive | Concrete Interface & File | Reuse Contract | Explicit Non-Goals / Boundaries | Still Right at Code Level? |
| --- | --- | --- | --- | --- |
| **Tier 1 `forced_flee` Source-Threat Tracking** | `ResolvedActorConditionSemantics.forcedFleeSourceEntityId?: EntityId` (`src/systems/status/status_condition_semantics.ts`) + `fleeBehavior(..., { threatEntityId })` (`src/ai/flee.behavior.ts`) + `ai.system.ts:585` | Any active non-suspended status effect activating a `causesForcedFlee` flag passes its `sourceEntityId` into `fleeBehavior`, which prioritizes retreating away from that specific threat (falling back to nearest hostile if dead/off-map). Serves `turned`, `frightened`, `panicked`, `aversion`, Bronze Dragon Repulsion Gas (`forced_flee`), and future *Repulsion* / *Antipathy* / *Fear* spells. | Does **not** encode D&D 3.5e cowering-when-cornered penalties, item-dropping (`panicked`), or mind-affecting/fear immunity checks (those stay in Tier 2 `conditions/*.json` and `hasActorImmunity`). | **Yes** — 15 lines of clean Tier 1 code, eliminates any bespoke `repelled` condition file/enum. |
| **Tier 2 `resolveActiveProgressionTier` SPOC** | `resolveActiveProgressionTier(dndData, raceDef): DnD35ProgressionTier \| undefined` (`src/rulesets/dnd35e/families/dragon_tier_effects.ts`) | Single resolver used by all 7+ progression-tier consumers: resolves explicit `dndData.ageCategoryId` first, else falls back to `resolveHighestDragonTierForHd(raceDef, racialHdCount)` when `rhdProgression.tiers.length > 0`. Works identically for True Dragons, Elementals, and modded multi-tier RHD races. | Does **not** mutate `DnD35EntityData` or allocate pools; pure read-only lookup. | **Yes** — eliminates silent `undefined` bugs across 7 call sites. |
| **Tier 2 `resolveWeightedSpellLoadout` SPOC** | `DnD35SpellLoadoutSchema` (`creature_system.types.ts`) + `resolveWeightedSpellLoadout(...)` (`src/rulesets/dnd35e/magic/spell_loadout_resolver.ts`) | Pure deterministic function taking `{ guaranteedSpells, weightedPool: [{ spellId, weight }], schoolWeights?, fallbackToClassList? }`, a `DnD35ClassDefinition`, `effectiveCasterLevel`, and `sysContent`. Caps picks per spell level using `classDef.progression[clampedCL].spellsKnown` (or `spellsPerDay` fallback for classes without `spellsKnown`), filters by `resolveSpellLevelForActorClass` + `isSpellAlignmentAllowedForActor`, includes `guaranteedSpells` first, then fills remaining quotas without duplicates via seeded `rng.getWeightedValue`. Reusable across True Dragons, Nymphs, Rakshasas, Planetars, and NPC casters. | Does **not** run for PC characters built through Character Builder (PCs choose known spells in `levelHistory`); does **not** re-roll on save/load because resolved `knownSpellIds` are stored as concrete `string[]` in `DnD35EntityData`. | **Yes** — small (~110 lines), zero coupling to dragons, huge leverage for every future bestiary/NPC caster. |
| **Tier 2 `innateCasterLevel` Spellbook Stacking** | `buildActorSpellbooksByClass(..., innateCastingOverride?)` (`src/rulesets/dnd35e/progression/ledger_features_spells.ts`) | Adds a race/tier's `innateCasterLevel` to the matching `innateCastingClassId` (default `'sorcerer'`) effective caster level — synthesizing the spellbook even when the actor has 0 class levels in that class, and stacking additively when the actor also takes Sorcerer levels (RAW SRD). | Does **not** add Sorcerer HD, BAB, saves, or class features like Summon Familiar (innate casting grants spells/CL only per RAW SRD). | **Yes** — already declared in `DnD35ProgressionTierSchema` on `dragon_iron`/`dragon_purple`. |
| **Tier 2 Frightful Presence Projection** | `buildDragonFrightfulPresenceAura(raceDef, activeTier)` inside `collectActorProximityAuras` (`src/rulesets/dnd35e/combat/proximity_aura_resolver.ts`) | Whenever `activeTier?.frightfulPresence === true`, projects a canonical `DnD35ProximityAuraDescriptor` (`auraId: 'frightful_presence'`, `category: 'ex'`, `radiusFt: tierIndex * 30`, `maxTargetHdBelowSource: true`, `excludedTargetTagsAny: ['type:dragon']`, Will DC `10 + floor(HD/2) + Cha`, `immunityOnSaveHours: 24`, `detached_duration: '4d6'`, `lowHdThreshold: 4`, `lowHdConditionId: 'panicked'`, `conditionId: 'shaken'`). | Uses existing M241 `proximity_aura_resolver.ts` engine verbatim — zero new aura machinery. | **Yes** — brings a dead boolean on all 12 True Dragons live with ~35 lines. |
| **Old-Brain Eviction: Legacy `race.breathWeapon`** | Remove from `DnD35RaceDefinitionSchema`, `races.ts`, `dragon_tier_effects.ts`, and all 10 SRD dragons | All breath weapons live exclusively in `race.breathWeapons[]` with `rangeFtBySize` and `effectTags`. | Zero backward-compatibility shims for singular `breathWeapon`. | **Yes** — confirmed zero external callers across all 1,762 JSONs & 5 campaigns. |

---

## 2. SPOC & Reuse Table (Step 1 First + Old-Brain Eviction)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| **Forced-flee threat resolution** | **Extend** `resolveActorConditionSemantics` (`status_condition_semantics.ts`) + `fleeBehavior` (`flee.behavior.ts`) + `getActorConditionFlagIds` (`dnd35e_ruleset.ts`) | `ai.system.ts:585`, `turned.json`, `frightened.json`, `panicked.json`, `aversion`, Bronze Dragon Repulsion Gas (`forced_flee`) | Prevents bespoke `repelled` condition file/enum and fixes missing forced-flee on `frightened`/`panicked` + source-unaware fleeing. |
| **Active progression tier resolution** | **Create** `resolveActiveProgressionTier` (`dragon_tier_effects.ts`) | `effect_bundle.ts:420`, `dnd35e_dag_adapter.ts:1186`, `ledger_resource_pools.ts:185,1039`, `invariant_scaling.ts:348`, `roll_intervention.ts:411`, `sla_scaling.ts:128`, `archetype_resolver.ts:190`, `proximity_aura_resolver.ts`, `level_ledger.ts` | Eliminates 7 duplicated `ageCategoryId ? tiers.find(...) : undefined` lookups and silent `undefined` drops on archetype-hydrated dragons. |
| **Dragon tier stats, weapon scaling & DR bypass** | **Extend** `resolveDragonTierSnapshot` (`dragon_tier_effects.ts`) | `dragon_synthesizer.ts`, `races.ts`, `syncEntityDragonAgeTier` | Evicts duplicate weapon-scaling & unconditional magic-bypass bug in `dragon_synthesizer.ts`; fixes missing base Bite/Claw size scaling in `resolveDragonTierSnapshot`. |
| **Archetype race/tier provenance** | **Extend** `DnD35ArchetypeSchema` (`raceId?`, `ageCategoryId?`) + `hydrateArchetypeData` (`archetype_resolver.ts`) | `dragon_synthesizer.ts`, `elemental_synthesizer.ts`, `archetype_resolver.ts` | Fixes critical bug where `hydrateArchetypeData` looked up `races['dragon_red_very_old']` → `undefined`, stripping breath weapons, SLAs, and Frightful Presence from spawned dragons! |
| **NPC weighted spell loadout** | **Create** `resolveWeightedSpellLoadout` (`magic/spell_loadout_resolver.ts`) | `archetype_resolver.ts` (for races with `innateSpellLoadout` or class casters with `spellLoadout`), `dnd35e_validator.ts` | Prevents hardcoded dragon spell lists in `.ts` and provides one reusable weighted-pool loader for all NPC casters. |
| **Innate racial casting level** | **Extend** `buildActorSpellbooksByClass` (`ledger_features_spells.ts`) | `level_ledger.ts`, `archetype_resolver.ts` | Replaces dead `tier.innateCasterLevel` / `tier.innateCastingClassId` fields; stacks with Sorcerer levels cleanly. |
| **Breath weapon resolution & immunity gate** | **Extend** `executeBreathWeapon` (`breath_weapon_resolver.ts`) + **Evict** legacy `race.breathWeapon` | `dragon_tier_effects.ts`, `races.ts`, `creature_system.types.ts`, all 10 SRD dragon JSONs | Evicts non-scaling legacy `breathWeapon` path and adds `hasActorImmunity` + contextual save DAG evaluation on breath modes. |
| **Dragon SLA caster level** | **Extend** `resolveSlaCasterLevel` (`sla_scaling.ts`) with `'tier_or_caster_level'` | All 10 SRD True Dragons' `slaUnlocksByTier` | Enforces SRD RAW (`max(ageCategoryIndex, sorcererCasterLevel)`) without hardcoded fixed CL overrides. |
| **Rule key `ignore_skill_size_penalty:hide`** | **Extend** `DND35E_RULE_KEY` (`protocol_keys.constants.ts`) | `dnd35e_dag_adapter.ts:1416`, `dragon_purple.json` | Clears the 1 automated M242 parity finding (`unknown_rule_key`). |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| **Bronze Dragon Repulsion Gas** | Bespoke `conditions/repelled.json` + enum + AI branch | `breathWeapons[]` mode with `effectKind: 'condition'`, `applyConditionId: 'forced_flee'`, `effectTags: ['compulsion', 'mind_affecting']`, `conditionDurationDice: '1d6'`, `durationAddTierIndex: true`, `saveType: 'will'`, `saveEffect: 'negates'` | **Yes** — zero `.ts` edits for any forced-flee breath/spell. |
| **Dragon Frightful Presence** | `if (race.id.startsWith('dragon_'))` check in combat loop | `tier.frightfulPresence: true` projected via `DnD35ProximityAuraDescriptor` in `proximity_aura_resolver.ts` | **Yes** — any custom RHD race setting `frightfulPresence: true` gets it automatically. |
| **Breath Weapon Immunities** | `if (mode.applyConditionId === 'asleep') checkSleepImmune()` | `DnD35BreathWeaponModeSchema.effectTags: z.array(z.string()).default([])` checked via `hasActorImmunity(targetTags, targetDnd.immunities, key)` for every tag in `mode.effectTags` + `mode.applyConditionId` | **Yes** — works for `sleep`, `paralysis`, `mind_affecting`, `compulsion`, `fear`, `slow`, or modded tags. |
| **NPC Dragon Spells Known** | Hardcoded `RED_DRAGON_SPELLS = [...]` map in `.ts` | `DnD35SpellLoadoutSchema` (`innateSpellLoadout` on `DnD35RaceDefinitionSchema`: `{ guaranteedSpells, weightedPool: [{ spellId, weight }], schoolWeights?, fallbackToClassList? }`) | **Yes** — campaign authors configure guaranteed + weighted pools purely in JSON for any race/caster. |
| **True Dragon SLA Scaling** | Hardcoding `if (race.creatureType === 'dragon') cl = ...` | `DnD35SlaUnlockEntrySchema.casterLevelFormula` enum extended with `'tier_or_caster_level'` | **Yes** — any tiered race with innate casting can opt in via JSON. |
| **Dragon Natural Weapon Magic Bypass** | Always granting `[DR_BYPASS_KEY.Magic]` in `dragon_synthesizer.ts` | Derive `weaponBypassTags` from `tier.damageReduction !== undefined` (SRD rule: creatures with DR/magic have natural weapons treated as magic for overcoming DR) | **Yes** — automatically right for Wyrmlings (no DR) and Young Adults+ (DR 5–20/magic). |

Canonical field names check:
- Zero new aliases introduced; **removes** duplicate legacy `race.breathWeapon`.
- Zero uncached Zod `.parse()` calls in hot loops (all schemas parsed only at load/edit boundaries).

---

## 4. Step-by-Step Implementation Blueprint & Precise Code Snippets

### Step 1 — Tier 1 Console `forced_flee` Source Tracking & Tier 2 Protocol Key
1. **`src/systems/status/status_condition_semantics.ts`:**
   - Add `readonly forcedFleeSourceEntityId?: EntityId | undefined;` to `ResolvedActorConditionSemantics`.
   - Inside `resolveActorConditionSemantics`, when an active non-suspended `eff` activates a flag with `causesForcedFlee === true` and `eff.sourceEntityId !== undefined`, capture the first `forcedFleeSourceEntityId = eff.sourceEntityId`.
2. **`src/ai/flee.behavior.ts` & `src/systems/ai.system.ts`:**
   ```ts
   // src/ai/flee.behavior.ts — prioritize explicit threatEntityId if alive & on map:
   const explicitThreatId = params.threatEntityId as EntityId | undefined;
   if (explicitThreatId !== undefined && explicitThreatId !== entityId) {
     const explicitPos = getComponent(state, explicitThreatId, ComponentType.Position);
     const explicitFighter = getComponent(state, explicitThreatId, ComponentType.Fighter);
     if (explicitPos && (!explicitFighter || explicitFighter.hp > 0)) {
       nearestThreat = explicitThreatId;
       threatX = explicitPos.x;
       threatY = explicitPos.y;
       threatZ = explicitPos.z ?? 0;
     }
   }
   ```
   ```ts
   // src/systems/ai.system.ts:585
   const condSem = resolveActorConditionSemantics(state, entityId);
   if (condSem.causesForcedFlee) {
     const fleeIntent = fleeBehavior(state, entityId, {
       threshold: Number.MAX_SAFE_INTEGER,
       ...(condSem.forcedFleeSourceEntityId !== undefined
         ? { threatEntityId: condSem.forcedFleeSourceEntityId }
         : {})
     });
     ...
   }
   ```
3. **`src/rulesets/dnd35e/dnd35e_ruleset.ts` (`getActorConditionFlagIds`):**
   - Expand each `condId` in `dndData.conditions` with any `condition:<flag>` tags from `sys?.conditionEffects[condId]?.grantedTags` (stripping `condition:`), so `frightened`, `panicked`, `turned`, and any future condition JSON carrying `"condition:forced_flee"` activates `causesForcedFlee` automatically.
4. **`public/data/rulesets/dnd35e/conditions/{frightened,panicked}.json`:**
   - Add `"condition:forced_flee"` to `grantedTags` in both files.
5. **`src/rulesets/dnd35e/constants/protocol_keys.constants.ts` & `src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts:1416`:**
   - Add `IgnoreSkillSizePenaltyHide: 'ignore_skill_size_penalty:hide'` to `DND35E_RULE_KEY` and replace the raw string literal at `dnd35e_dag_adapter.ts:1416`.

---

### Step 2 — Schemas & Legacy `race.breathWeapon` Eviction
1. **`src/rulesets/dnd35e/types/system/creature_system.types.ts`:**
   - **Delete** `breathWeapon: z.object(...).optional()` (lines 411–420).
   - Add `effectTags: z.array(z.string()).default([])` to `DnD35BreathWeaponModeSchema`.
   - Add `raceId: z.string().optional()` and `ageCategoryId: z.string().optional()` to `DnD35ArchetypeSchema`.
   - Extend `DnD35SlaUnlockEntrySchema.casterLevelFormula` with `'tier_or_caster_level'`.
   - Add reusable `DnD35SpellLoadoutSchema` and attach `innateSpellLoadout: DnD35SpellLoadoutSchema.optional()` on `DnD35RaceDefinitionSchema` (and `spellLoadout: DnD35SpellLoadoutSchema.optional()` on `DnD35ArchetypeSchema`):
     ```ts
     export const DnD35WeightedSpellEntrySchema = z.object({
       spellId: z.string().min(1),
       weight: z.number().positive().default(1)
     });
     export const DnD35SpellLoadoutSchema = z.object({
       guaranteedSpells: z.array(z.string().min(1)).default([]),
       weightedPool: z.array(DnD35WeightedSpellEntrySchema).default([]),
       schoolWeights: z.record(z.string(), z.number().positive()).optional(),
       fallbackToClassList: z.boolean().default(true)
     });
     export type DnD35SpellLoadoutSpec = z.infer<typeof DnD35SpellLoadoutSchema>;
     ```
2. **`src/rulesets/dnd35e/types/dnd35e.types.ts`:**
   - Extend `DnD35ActorSpellLikeAbilityEntry['casterLevelFormula']` union with `'tier_or_caster_level'`.
3. **`src/rulesets/dnd35e/races.ts`:**
   - Remove the deleted `if (race.breathWeapon)` block at lines 115–117 (`race.breathWeapons` loop at line 118 already covers all breath weapons).
4. **`src/rulesets/dnd35e/dnd35e_validator.ts`:**
   - Validate `raceDef.innateSpellLoadout.guaranteedSpells` and `weightedPool[].spellId` against `sys.spells` (same severity `'error'` as `slaUnlocksByTier`).

---

### Step 3 — `resolveActiveProgressionTier` SPOC, `resolveDragonTierSnapshot` Consolidation & `ageCategoryId` Provenance
1. **`src/rulesets/dnd35e/families/dragon_tier_effects.ts`:**
   - Add canonical SPOC:
     ```ts
     export function resolveActiveProgressionTier(
       dndData: Pick<DnD35EntityData, 'ageCategoryId' | 'tracks'>,
       raceDef: DnD35RaceDefinition | undefined,
       classesDict?: Readonly<Record<string, unknown>>
     ): DnD35ProgressionTier | undefined {
       const tiers = raceDef?.rhdProgression?.tiers;
       if (!tiers || tiers.length === 0) return undefined;
       if (dndData.ageCategoryId !== undefined) {
         const explicit = tiers.find((t) => t.tierId === dndData.ageCategoryId);
         if (explicit) return explicit;
       }
       const racialHdCount = dndData.tracks
         .filter((t) => t.trackCategory === 'racial_hd' || (classesDict !== undefined && classesDict[t.trackId] === undefined) || t.trackId.startsWith('racial_'))
         .reduce((sum, t) => sum + t.levels, 0);
       return resolveHighestDragonTierForHd(raceDef, Math.max(1, racialHdCount));
     }
     ```
   - Remove legacy `if (raceDef.breathWeapon)` branch (lines 136–156) and route `resolveActorBreathWeaponModes` through `resolveActiveProgressionTier`.
   - In `resolveDragonTierSnapshot`: scale base `dragonRace.naturalWeapons` dice from `dragonRace.size` to `tier.sizeCategory` via `scaleWeaponDamageDice(w.damageDice, dragonRace.size, tier.sizeCategory)` before applying `resolveDragonNaturalWeaponWithReach` (leaving explicit `tier.unlockedNaturalWeapons` dice intact!). Also expose `weaponBypassTags: ReadonlyArray<string>` (`tier.damageReduction !== undefined ? [DR_BYPASS_KEY.Magic] : []`) and update `syncEntityDragonAgeTier` to grant `DR_BYPASS_KEY.Magic` when `tier.damageReduction !== undefined`.
2. **`src/rulesets/dnd35e/families/dragon_synthesizer.ts` & `elemental_synthesizer.ts`:**
   - Route `synthesizeDragonFromRaceTier` through `resolveDragonTierSnapshot(dragonRace, ageCategoryId)` (single source of truth for natural weapons, reach, movement modes, natural armor, LA, unlocked feats, unlocked tags, and conditional magic DR bypass).
   - Emit `raceId: dragonRace.id` and `ageCategoryId: tier.tierId` on the returned `DnD35Archetype` (and emit `raceId: elementalRace.id` + `ageCategoryId: tier.tierId` on `elemental_synthesizer.ts` too!).
3. **Route all 7 fragmented call sites through `resolveActiveProgressionTier`:**
   - `src/rulesets/dnd35e/effect_bundle.ts:420`
   - `src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts:1186`
   - `src/rulesets/dnd35e/progression/ledger_resource_pools.ts:185, 1039`
   - `src/rulesets/dnd35e/combat/invariant_scaling.ts:348`
   - `src/rulesets/dnd35e/combat/roll_intervention.ts:411`
   - `src/rulesets/dnd35e/magic/sla_scaling.ts:128` (+ handle `'tier_or_caster_level'` in `resolveSlaCasterLevel`)
   - `src/rulesets/dnd35e/archetype_resolver.ts`:
     - Resolve `raceDef` from `races[archetype.raceId ?? archetype.archetypeId]`!
     - Resolve `activeTier = resolveActiveProgressionTier({ ageCategoryId: archetype.ageCategoryId, tracks }, raceDef, classesDict)`.
     - Pass `activeTier` to `collectRaceSlaUnlocks(raceDef, totalHd, activeTier)`!
     - Merge `tierSnap.unlockedModifiers`, `tierSnap.unlockedFeats`, `tierSnap.unlockedTags` when `activeTier` is present, and persist `ageCategoryId: activeTier.tierId` on the hydrated `DnD35EntityData`!

---

### Step 4 — Reusable `resolveWeightedSpellLoadout` SPOC & `tier.innateCasterLevel` Wiring
1. **Create `src/rulesets/dnd35e/magic/spell_loadout_resolver.ts`:**
   - Export `resolveWeightedSpellLoadout(params)`:
     - Reads `row = getClassLevelRow(classDef, Math.max(1, Math.min(classDef.maxLevel, effectiveCasterLevel)))`.
     - Determines target count per spell level (`0..maxCastableSpellLevel`) from `row.spellsKnown` (or `row.spellsPerDay` for classes without `spellsKnown`).
     - Bucketizes `spec.guaranteedSpells` by `resolveSpellLevelForActorClass(spell, classDef.id, expandedSpellLevels, classDef.spellListAliasIds)` (validating alignment legality via `isSpellAlignmentAllowedForActor`), adding guaranteed spells first up to each level's quota.
     - For any remaining slots at spell level `L`, builds a weighted candidate map from `spec.weightedPool` entries at spell level `L` (not already picked), plus optional `fallbackToClassList` candidates weighted by `spec.schoolWeights?.[spell.school] ?? 1`, and draws sequentially without replacement using `rng.getWeightedValue(weights)` (deterministic seeded ROT.RNG!).
     - Returns `{ knownSpellIds: ReadonlyArray<string> }` (sorted deterministically by spell level then ID for clean serialization/inspection).
2. **`src/rulesets/dnd35e/progression/ledger_features_spells.ts` (`buildActorSpellbooksByClass`):**
   - Accept optional `innateCasting?: { readonly classId: string; readonly casterLevel: number; readonly defaultKnownSpellIds?: ReadonlyArray<string> }` parameter.
   - Build the candidate class list from `tracks` UNION `[innateCasting.classId]` (if `innateCasting.casterLevel > 0`).
   - Compute `effectiveCasterLevel = classEffectiveCL + (classDef.id === innateCasting?.classId ? innateCasting.casterLevel : 0)` (clamped to `classDef.maxLevel` for table lookup while preserving full `effectiveCasterLevel` for spell scaling!).
   - Seed `knownSet` with `innateCasting.defaultKnownSpellIds` when `classDef.id === innateCasting.classId` (only populated for NPC hydration; PCs pass `defaultKnownSpellIds: undefined` so they pick spells in `levelHistory`!).
3. **`src/rulesets/dnd35e/level_ledger.ts` & `src/rulesets/dnd35e/archetype_resolver.ts`:**
   - In `level_ledger.ts`: pass `{ classId: activeTier.innateCastingClassId ?? 'sorcerer', casterLevel: activeTier.innateCasterLevel }` into `buildActorSpellbooksByClass` whenever `activeTier?.innateCasterLevel && activeTier.innateCasterLevel > 0` (also merging any previously hydrated `currentData.spellbooksByClass[innateClassId]?.knownSpellIds` for NPCs whose ledger is rebuilt).
   - In `archetype_resolver.ts`: if `activeTier?.innateCasterLevel` > 0 (or an archetype has spellcasting tracks), compute `defaultKnownSpellIds` via `resolveWeightedSpellLoadout(archetype.spellLoadout ?? raceDef?.innateSpellLoadout, ...)` and populate `spellbooksByClass` + `knownSpells` on the hydrated `DnD35EntityData`!

---

### Step 5 — Live Dragon Frightful Presence & Breath Weapon Immunity Gate
1. **`src/rulesets/dnd35e/combat/proximity_aura_resolver.ts`:**
   - Add `buildDragonFrightfulPresenceAura(raceDef, activeTier)`:
     - Projects `DnD35ProximityAuraDescriptor`: `auraId: 'frightful_presence'`, `name: 'Frightful Presence'`, `radiusFt: activeTier.tierIndex * 30`, `category: 'ex'`, `recipientScope: 'enemies'`, `maxTargetHdBelowSource: true`, `excludedTargetTagsAny: ['type:dragon']`, `saveGate: { saveType: 'will', dcBase: 10, dcScaling: 'half_hd', dcAbility: 'cha', dcBonus: 0, effectTags: ['aura', 'ex', 'fear', 'mind_affecting'], immunityCheckKeys: ['fear', 'mind_affecting'], immunityOnSaveHours: 24 }`, `persistence: { mode: 'detached_duration', durationDice: '4d6', isPermanent: false }`, `payload: { statusEffectId: 'shaken', conditionId: 'shaken', lowHdThreshold: 4, lowHdConditionId: 'panicked', modifiers: [], grantedTags: [], polarity: 'debuff', breakOnHitSource: false }`.
   - Call inside `collectActorProximityAuras` via `resolveActiveProgressionTier(sourceDnd, raceDef, sysContent.classes)` when `activeTier?.frightfulPresence === true`.
2. **`src/rulesets/dnd35e/combat/breath_weapon_resolver.ts`:**
   - Merge `mode.effectTags` into `breathTags`.
   - Evaluate `tDag = evaluateDnD35eEntityDAG(nextState, tid, { effectTags: breathTags, targetTags: actorSelfTags }) ?? evaluateDnD35eEntityDAG(nextState, tid)`.
   - Before rolling/applying `effectKind === 'condition'` or `effectKind === 'ability_damage'`:
     - Build immunity check keys from `[...(mode.effectTags ?? []), ...(mode.applyConditionId ? [mode.applyConditionId] : []), ...(mode.effectKind === 'ability_damage' ? ['ability_damage'] : [])]` (mapping `'asleep' -> 'sleep'`, `'paralyzed' -> 'paralysis'`).
     - If any key matches `hasActorImmunity(targetTags, targetDnd.immunities, key)`, log immunity message and `continue`.
   - When applying `mode.effectKind === 'condition'`:
     - Only push `mode.applyConditionId` into `tDnd.conditions` when `sysContent.conditionEffects[mode.applyConditionId] !== undefined` (so Console-level flags like `'forced_flee'` apply cleanly via `applyStatusEffect` without polluting `DnD35ConditionId[]`).
     - Forward `grantedTags: [...(condDef?.grantedTags ?? []), ...mode.effectTags.map((t) => \`effect:\${t}\`)]` into `applyStatusEffect` so suspension wards and Console `causesForcedFlee` see them immediately.

---

### Step 6 — Author 7 High-Impact Combat Dragon SLA Spells
Author clean, fully wired JSON definitions in `public/data/rulesets/dnd35e/spells/` and register IDs in `system_content_spell_ids_{c_to_h,i_to_z}.ts`:
1. `dominate_person.json` (Ench 5 [Compulsion, Mind-Affecting], Will negates, `dominated`, target `type:humanoid` — Green Ancient+)
2. `sunburst.json` (Evoc 8 [Light], 80-ft burst, Ref partial: `6d6` untyped/radiant (`1d6/CL` max `25d6` vs undead/light-vulnerable) + permanent `blinded` — Gold Ancient+)
3. `gust_of_wind.json` (Evoc 2 [Air], 60-ft line, Fort negates, `knocked_down` / `blown_away` — White Adult+)
4. `reverse_gravity.json` (Trans 7, 10-ft/lvl cylinder, Ref negates/fall damage `4d6` + `prone` — Silver Great Wyrm)
5. `spider_climb.json` (Trans 2, touch, grants climb speed 20 ft via `movement_speed:climb:20` / `trait:spider_climb` — Copper trait / general Sor/Wiz 2)
6. `insect_plague.json` (Conj (Summoning) 5, AoE swarm `2d6` piercing + `nauseated` Fort negates — Black Ancient+)
7. `wall_of_ice.json` (Evoc 4 [Cold], AoE/barrier cold `1d6/CL` (max `15d6`) or ice-hemisphere Ref negates — White Ancient+)

---

### Step 7 — Full RAW SRD Data Parity Across All 13 Dragon Files (`public/data/rulesets/dnd35e/races/`)
Using our verbatim parsed `srd.dndtools.org` tables (verified against every SRD row), update:
- **All 10 SRD True Dragons (`dragon_{black,blue,green,red,white,brass,bronze,copper,gold,silver}.json`):**
  - Set `sourceOrigin: "srd"`.
  - **Evict** legacy singular `breathWeapon`; author canonical `breathWeapons[]` with exact RAW `rangeFtBySize` (Cone `15/20/30/40/50/60/70`, Line `30/40/60/80/100/120/140`), exact RAW dice (`White 1d6..12d6`, `Brass 1d6..12d6`, `Copper 2d4..24d4`, etc.), and all **5 Metallic secondary gas breaths** (`Brass` Sleep Gas `asleep` Will `['sleep','mind_affecting']`; `Bronze` Repulsion Gas `forced_flee` Will `['compulsion','mind_affecting']`; `Copper` Slow Gas `slowed` Fort `['slow']`; `Gold` Weakening Gas `1 STR/age` Fort `['ability_damage']`; `Silver` Paralyzing Gas `paralyzed` Fort `['paralysis']`).
  - Fix **DR** on all 10 to RAW `5, 5, 10, 10, 15, 15, 20, 20/magic` (tiers 5–12).
  - Fix **SR**, **CR**, **Ability Score Deltas**, **Natural Armor**, **Size**, **HD**, **Movement Speeds & Maneuverability**, and **LA** (Wyrmling–Juvenile where playable, `null` for `—`) across all 12 tiers from verbatim SRD tables.
  - Fix **Silver Dragon** immunities to `["acid", "cold"]` + `vulnerabilities: ["fire"]` (RAW SRD!).
  - Populate **exact RAW `innateCasterLevel` & `innateCastingClassId: "sorcerer"`** across all 10 SRD dragons (`White 1..13`, `Black 1..15`, `Blue/Green 1..17`, `Red/Brass/Bronze/Copper/Gold/Silver 1..19`).
  - Populate thematic **`innateSpellLoadout`** (`guaranteedSpells` + `weightedPool`) using verified existing Sorcerer spells for each dragon variety (e.g., Red: `shield`, `mage_armor`, `fireball`, `haste`, `greater_invisibility`, `dispel_magic`, etc.).
  - Populate **`slaUnlocksByTier`** (numeric tier keys `"1".."12"`, `casterLevelFormula: "tier_or_caster_level"`) with all 24 existing + 7 new combat dragon SLA spells.
  - Populate **racial `classSkills`** and **special quality `traitBundles`** (Water Breathing → `trait:water_breathing`, Icewalking → `ignore_difficult_terrain:snow_ice` + climb speed, Spider Climb → climb speed, Cloudwalking → `trait:cloudwalking`, Alternate Form → `alter_self`/`polymorph` 3/day SLA on Gold/Silver Wyrmling & Bronze Young+).
- **2 Non-SRD Playable True Dragons (`dragon_iron.json`, `dragon_purple.json`):**
  - Preserve 100% of Myn benchmark stats/tiers/breath weapons; add thematic `innateSpellLoadout` so archetype-spawned Iron/Purple dragons also get Sorcerer spells cleanly.
- **Wyvern (`wyvern.json`):**
  - Add canonical `improved_grab` on-hit rider to `talon`.

---

### Step 8 — `docs/MILESTONES.md`, Parity Baseline & SSOT Sync
- Update `docs/MILESTONES.md`:
  - Mark **M242** complete with concise summary.
  - Update **M246**, **M247**, **M248**, **M249** handoff notes with exact spell-to-milestone ownership (adding the 13 deferred dragon utility SLAs to M246/M248/M249 and noting the 5 M236 spells already built in M241).
- Re-run `bun scripts/audit-content-parity.ts`, `bun scripts/map-codebase.ts`, `bun scripts/merge-console-primitives.ts`, `bun scripts/recompute-primitive-fingerprints.ts`.

---

## 5. Cascading Effects & Dependency Check

- **Downward dependency direction (`lint:arch`):**
  - `src/systems/status/status_condition_semantics.ts` & `src/ai/flee.behavior.ts` remain 100% ruleset-agnostic (Tier 1).
  - `src/rulesets/dnd35e/magic/spell_loadout_resolver.ts` imports only from `src/core/rng.ts`, `progression/ledger_features_spells.ts`, `builder/builder_spells.ts`, `progression.ts`, and `types/` — zero upward or cyclic imports.
- **Save-schema stability:**
  - `DnD35EntityData` already serializes `ageCategoryId`, `raceId`, `spellbooksByClass`, `knownSpells`, `spellLikeAbilities`, and `auraImmunityUntilTurnBySource` as plain JSON.
  - Weighted NPC spell loadouts resolve once at hydration and store concrete `knownSpellIds: string[]`, so save/load round-trips are 100% stable and deterministic.
- **Existing benchmark regression safety:**
  - Verified `bestiary_races_templates.test.ts` (Red Wyrmling/Adult/GW, Gold Ancient) and `myn_dragon_benchmarks.test.tsx` (Gold/Iron/Purple Very Young) assertions all match verbatim SRD values.
  - Check existing AI/fear tests after adding `"condition:forced_flee"` to `frightened.json`/`panicked.json`.

---

## 6. Authentic Live-Pipeline Test Strategy

Create **`tests/dnd35e/m242_true_dragon_races_parity.test.ts`** exercising real entry points (`loadCampaignFromDisk`, `hydrateArchetypeData`, `synthesizeDragonFromRaceTier`, `applyCharacterCreationToPlayer`, `applyLevelUpToActor`, `executeBreathWeapon`, `evaluateProximityAuras`, `processAITurn`, `castDnD35eSpell`, `serializeState`/`deserializeState`):
1. **RAW SRD 10-Dragon Table Verification:** Verify DR (`5,5,10,10,15,15,20,20/magic`), species-specific SR/CR/CL/breath dice, Silver dual `acid`+`cold` immunity, and zero legacy `breathWeapon` field across all 13 dragon files.
2. **Unified Hydration & `resolveActiveProgressionTier` SPOC:** Hydrate `dragon_red_very_old` (and Wyrmling vs Adult Red) via `synthesizeDragonFromRaceTier` + `hydrateArchetypeData` — verify `raceId`, `ageCategoryId`, Wyrmling lacks magic DR bypass while Young Adult+ has `DR_BYPASS_KEY.Magic`, Bite/Claw dice scale properly, Colossal Red breathes 70 ft (not 30 ft), and SLAs unlock strictly by age tier with `'tier_or_caster_level'` CL.
3. **Live Frightful Presence (Ex):** Adult Red Dragon triggers `evaluateProximityAuras` — verify `<=4 HD` foe becomes `panicked`, `>=5 HD` foe (< dragon HD) becomes `shaken`, `>= dragon HD` foe and other `type:dragon` actors are unaffected, successful save grants 24h immunity, and Antimagic Field does NOT suppress it (`category: 'ex'`).
4. **Metallic Secondary Gas Breaths, Immunity Gate & Shared `forced_flee` Source Tracking:**
   - Brass Sleep Gas (`asleep` on human, **immune** on Elf/Dragon/Undead).
   - Silver Paralyzing Gas (`paralyzed` on human, **immune** on Dragon/Undead).
   - Copper Slow Gas (`slowed`, Fort).
   - Bronze Repulsion Gas (`forced_flee`, Will, **affects** Fear-immune Paladin, **immune** on Mind-Affecting-immune Construct/Undead, and AI `processAITurn` flees directly away from the Bronze Dragon via `forcedFleeSourceEntityId`!).
   - Verify `frightened` and `panicked` also drive `causesForcedFlee` via the exact same Console pipeline.
5. **Innate Sorcerer Casting & Deterministic Weighted Spell Loadout:**
   - NPC Adult Red Dragon hydrates with Sorcerer CL 7, guaranteed spells present, weighted pool fills remaining `spellsKnown` slots deterministically for a given RNG seed without duplicates.
   - PC Dragon taking Sorcerer class levels via `applyCharacterCreationToPlayer` + `applyLevelUpToActor` stacks innate Sorcerer CL + Sorcerer class levels without overwriting PC chosen spells!
6. **Wyvern `improved_grab` + Purple Dragon `ignore_skill_size_penalty:hide` + 7 New Combat SLA Spells:**
   - Verify Wyvern talon triggers `improved_grab`, Purple Dragon Hide check ignores size penalty via `DND35E_RULE_KEY.IgnoreSkillSizePenaltyHide`, and casting new combat SLAs (`dominate_person`, `sunburst`, `gust_of_wind`, `reverse_gravity`, `spider_climb`, `insect_plague`, `wall_of_ice`) resolves cleanly.
7. **Save/Load Round-Trip:** Serialize & deserialize an Adult Metallic Dragon with active Frightful Presence cooldowns, innate Sorcerer spellbook, and weighted known spells; confirm identical state post-reload.

---

## 7. Task-Specific Planning Considerations *(Self-Extending)*

- [x] **1. `dragon_synthesizer.ts` vs. `races.ts` Base Natural-Weapon Dice Source:**
  - *Trap:* If `dragon_red.json` defines Wyrmling `bite: 1d8` (Medium) and `dragon_white.json` defines Wyrmling `bite: 1d4` (Tiny), scaling from `dragonRace.size` to `tier.sizeCategory` in `resolveDragonTierSnapshot` yields exact SRD dice for EVERY size (`Tiny 1d4 -> Small 1d6 -> Medium 1d8 -> Large 2d6 -> Huge 2d8 -> Gargantuan 4d6 -> Colossal 4d8` for Bite; `Tiny 1d3 -> Small 1d4 -> Medium 1d6 -> Large 1d8 -> Huge 2d6 -> Gargantuan 2d8 -> Colossal 4d6` for Claw). We will verify base `bite`/`claw` dice on all 10 SRD dragons match their Wyrmling `race.size`!
- [x] **2. PC Dragon vs. NPC Dragon Known-Spell Separation:**
  - *Trap:* If `buildActorSpellbooksByClass` ran `resolveWeightedSpellLoadout` inside `level_ledger.ts`, a PC dragon leveling up would get random NPC spells injected!
  - *Resolution:* `resolveWeightedSpellLoadout` ONLY runs during NPC `hydrateArchetypeData`. `level_ledger.ts` only stacks `innateCasterLevel` onto `spellsPerDay`/`effectiveCasterLevel` and reads PC spells strictly from `levelHistory` (while preserving pre-existing NPC `knownSpellIds` if an NPC's ledger is ever rebuilt).
- [x] **3. `applyStatusEffect` / `status_tick.ts` Clearing Console-Only `'forced_flee'`:**
  - *Trap:* In `breath_weapon_resolver.ts`, `applyConditionWithEscalation(tDnd.conditions, mode.applyConditionId as DnD35ConditionId)` blindly cast `applyConditionId` into `DnD35ConditionId`.
  - *Resolution:* Check `const isRulesetCondition = sysContent.conditionEffects[mode.applyConditionId] !== undefined;` — only add to `tDnd.conditions` and set `linkedConditionId` when `isRulesetCondition` is true; otherwise `'forced_flee'` lives cleanly as a Console `ActiveStatusEffect` with `sourceEntityId: actorId` and auto-expires cleanly in `status_tick.ts`.
- [x] **4. `dragon_gold` `wyrmling` vs `myn_dragon_benchmarks.test.tsx`:**
  - *Trap:* `myn_dragon_benchmarks.test.tsx` tests Gold Very Young (`11 HD`, `large`, `LA 5`, `Fly 200`, `Swim 60`, `['cone_of_fire', 'cone_of_weakening_gas']`, `4d10 fire`, `2 STR dmg`).
  - *Resolution:* Every single one of those values matches verbatim `srd.dndtools.org` Gold Dragon Very Young! We keep exact `modeId`s (`cone_of_fire`, `cone_of_weakening_gas`) intact so existing tests stay 100% green.
- [x] **5. `frightened` / `panicked` `causesForcedFlee` Impact on Existing Tests:**
  - *Trap:* Adding `"condition:forced_flee"` to `frightened.json` & `panicked.json` changes AI decisions for frightened/panicked NPCs from hunting/attacking to fleeing away from their source (which is RAW D&D 3.5e!).
  - *Resolution:* Run full `bun test` immediately after implementation and verify zero existing tests depend on a frightened/panicked NPC illegally standing its ground to attack.
