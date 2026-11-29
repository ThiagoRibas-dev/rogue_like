# Milestone 199 (Phase 52): Complete Remaining Legacy Protocol Literal Sweep, HD-by-HD Matrix Migration & Extended Validator Parity

Completes the Phase 52 hygiene sweep by migrating all 84 remaining raw protocol string literals onto the canonical `as const` Protocol Key Registries, converting the 5 legacy range-bucketed HD scaling tables (`celestial.json`, `fiendish.json`, `ogre.json`, `owlbear.json`, `wolf.json`) to explicit HD-by-HD matrices, fixing the SRD `fiendish.json` DR/subtype bug and `syncAppliedTemplatesForTotalHd` DR/resistance re-sync gap, and adding automated validator cross-checks and ESLint guardrails.

---

## User Review & Critical Decisions

> [!IMPORTANT]
> Because the Phase 1 questionnaire was dismissed, this plan adopts the recommended architectural defaults aligned with `AGENTS.md` §5 and the Level-20 Benchmark preliminary research (`docs/dnd35e/L20_BENCHMARK_PRELIMINARY_RESEARCH.md` §7.1 #2):
> - **Clean Schema Cutover to HD-by-HD Matrices:** Replaces legacy `hdTieredScaling` and `advancementRanges` range-bucket arrays with explicit HD-by-HD `Record<string, Entry>` maps (`hdScalingByHd` on templates and `advancementByHd` on racial HD progressions), matching `plaUnlocksByHd` and `classes/*.json`.
> - **SRD `fiendish.json` Fix & `syncAppliedTemplatesForTotalHd` Parity:** Fixes `fiendish.json` so `DR 10/magic` unlocks at `12+ HD` (instead of `8 HD`) and removes the erroneous `"evil"` subtype addition (matching Remi's `celestial.json`), while updating `syncAppliedTemplatesForTotalHd` to re-sync HD-scaled template `damageReduction` and `energyResistance` whenever an actor's total HD changes.
> - **Blocking Validator & ESLint Guardrails:** Enforces registered protocol keys (`trait:*`, `armor:*`, `load:*`, `alignment:*`, `lang:*`, `bypass:*`) in `scripts/run-validator.ts` (while keeping Tier 3 content-ID tags open per Rule #21) and bans raw `'bypass:*'`, `'natural_limb:*'`, `'item_ability:*'`, and `'pool:*'` string literals in `.eslintrc.cjs`.

---

## 1. Single-Point-of-Contact (SPOC) & Reuse Table (Rule #23)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| :--- | :--- | :--- | :--- |
| **Tier 1 & Tier 2 Protocol Key Vocabulary & Validator Sets** | `src/constants/protocol_keys.constants.ts` & `src/rulesets/dnd35e/constants/protocol_keys.constants.ts` (**Extend**) | All 26 `.ts` files with remaining raw protocol literals + `scripts/run-validator.ts`. | Eliminates 84 scattered `'trait:*'`, `'type:*'`, `'subtype:*'`, `'feature:*'`, `'status:*'`, `'rule:*'`, and `'armor:*'` string literals across combat, spatial, progression, builder, and DAG modules. |
| **Template HD-by-HD Matrix Resolution (`hdScalingByHd`)** | `resolveTemplateHdMatrixEntry(template, effectiveTotalHd)` in `src/rulesets/dnd35e/templates.ts` (**Create / Consolidate**) | `applyCreatureTemplate` AND `syncAppliedTemplatesForTotalHd` (`src/rulesets/dnd35e/templates.ts`). | Eliminates range-bucket iteration (`minHd`/`maxHd`) and fixes the split-brain gap where `syncAppliedTemplatesForTotalHd` updated SR/PR/PLAs on level-up/drain without updating HD-scaled template DR and energy resistances. |
| **Monster HD-by-HD Advancement Lookup (`advancementByHd`)** | `advanceMonsterByHitDice(archetype, targetHitDice)` in `src/rulesets/dnd35e/creature_advancement.ts` (**Extend**) | `advanceMonsterByHitDice` + `hydrateArchetypeFromRace` (`race_hydrator.ts`). | Replaces `advancementRanges` range-bucket scanning with $O(1)$ `advancementByHd[String(clampedTargetHd)]` lookup. |
| **Ruleset JSON Protocol Tag Validation** | `validateRulesetProtocolTags(inner, relFilename, errors)` in `scripts/run-validator.ts` (**Extend**) | `validateRulesetsDiskParity` (`scripts/run-validator.ts`). | Prevents typos in `trait:*`, `armor:*`, `load:*`, `alignment:*`, and `lang:*` tags across `grantedTags`, `tags`, and recursive `condition` blocks without restricting Tier 3 custom tags. |

---

## 2. Cascading Effects Matrix (Rule #15)

| Change | Upstream (Callers, Producers, Data Authors) | Downstream (Consumers, Renderers, Validators, Saves) | Lateral (Mirrors, Sibling Content, Docs, Tests) |
| :--- | :--- | :--- | :--- |
| **1. Protocol Key Registry Expansion & 26-File Sweep** | `src/constants/protocol_keys.constants.ts`, `src/rulesets/dnd35e/constants/protocol_keys.constants.ts`. | `combat_acf_riders.ts`, `semantic_tags.ts`, `semantic_tags_context.ts`, `floor_hazard_resolver.ts`, `dag_resolver.ts`, `combat_exchange_phases.ts`, `combat_exchange_pipeline.ts`, `bull_rush_resolver.ts`, `charge_resolver.ts`, `invariant_enforcement.ts`, `breath_weapon_resolver.ts`, `attack_routine.ts`, `flanking_graph.ts`, `light_exposure.ts`, `dnd35e_dag_adapter.ts`, `dnd35e_combat_adapter.ts`, `dnd35e_ruleset.ts`, `races.ts`, `templates.ts`, `spell_cast_resolver.ts`, `spell_cast_effects.ts`, `counterspell_interrupt.ts`, `ledger_features_spells.ts`, `builder_draft_prereq_context.ts`, `builder_prereq_proficiencies.ts`, `corpse.system.ts`. | `scripts/run-validator.ts`, `.eslintrc.cjs`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`. |
| **2. `hdTieredScaling` -> `hdScalingByHd` Matrix Migration** | `public/data/rulesets/dnd35e/templates/{celestial,fiendish}.json`, `DnD35TemplateSchema` (`creature_system.types.ts`). | `applyCreatureTemplate` & `syncAppliedTemplatesForTotalHd` (`templates.ts`), `scripts/run-validator.ts`. | `tests/currency_trade_and_campaign.test.ts`, `tests/phase51_phaseF4_l20_benchmark.test.tsx` (Remi L20 Celestial Raven), `tests/phase52_m199_protocol_hygiene.test.ts`. |
| **3. `advancementRanges` -> `advancementByHd` Matrix Migration** | `public/data/rulesets/dnd35e/races/{ogre,owlbear,wolf}.json` (+ removal of empty `"advancementRanges": []` from sibling `races/*.json`), `DnD35AdvancementHdEntrySchema` (`base_system.types.ts`, `creature_system.types.ts`). | `advanceMonsterByHitDice` (`creature_advancement.ts`), `race_hydrator.ts`, `archetype_resolver.ts`, `dragon_synthesizer.ts`, `elemental_synthesizer.ts`. | `tests/dnd35e_phase22_bestiary.test.ts`, `tests/phase52_m199_protocol_hygiene.test.ts`. |
| **4. Extended Validator Cross-Checks & ESLint Guardrail** | `VALID_DND35E_TRAIT_TAGS`, `VALID_DND35E_ARMOR_TAGS`, `VALID_DND35E_LOAD_TAGS`, `VALID_DND35E_ALIGNMENT_TAGS`, `isValidConsoleLangTag`. | `scripts/run-validator.ts`, `.eslintrc.cjs`. | `public/data/rulesets/dnd35e/item_enhancements.json` (`restful` tag cleanup), `docs/MILESTONES.md`. |

---

## 3. Declarative Purity & Anti-Hardcoding Audit Table (Rule #21)

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| :--- | :--- | :--- | :--- |
| **Template DR / Energy Resistance / CR Scaling by HD** | Hardcoding `if (templateId === 'celestial' && hd >= 12)` in `templates.ts`. | Declarative `hdScalingByHd: Record<string, DnD35TemplateHdMatrixEntry>` in `templates/*.json` resolved generically via `resolveTemplateHdMatrixEntry`. | **Yes** — any mod template can define arbitrary per-HD DR, energy resistances, and CR adjustments purely in JSON. |
| **Monster Size & CR Advancement by HD** | Hardcoding monster size thresholds in `creature_advancement.ts`. | Declarative `advancementByHd: Record<string, { sizeCategory, crAdjustment }>` in `races/*.json`. | **Yes** — any monster race can author its exact HD-by-HD size/CR progression table in JSON. |
| **Validator Protocol Tag Checking** | Validating every tag prefix including `feat:*`, `spell:*`, `domain:*`, or custom narrative tags against a hardcoded `.ts` list. | Validating **only** closed engine protocol namespaces (`trait:*`, `armor:*`, `load:*`, `alignment:*`, `lang:*`, `bypass:*`) while leaving content-ID and custom narrative tags completely open. | **Yes** — campaign authors can add new weapons, feats, domains, deities, and custom tags in JSON without editing any `.ts` file. |

---

## 4. Step-by-Step Implementation Specification & Code Snippets

### Step 1: Expand Tier 1 & Tier 2 Protocol Key Registries (`src/constants/protocol_keys.constants.ts` & `src/rulesets/dnd35e/constants/protocol_keys.constants.ts`)

1. In `src/constants/protocol_keys.constants.ts`, add `CONSOLE_SUBTYPE_TAG` and `isValidConsoleLangTag`:
```ts
/** Universal creature-subtype tags read by Tier 1 Console systems (e.g. incorporeal corpse suppression). */
export const CONSOLE_SUBTYPE_TAG = {
  Incorporeal: 'subtype:incorporeal'
} as const;

/** Union of canonical Tier 1 creature-subtype tags. */
export type ConsoleSubtypeTag = (typeof CONSOLE_SUBTYPE_TAG)[keyof typeof CONSOLE_SUBTYPE_TAG];

/**
 * Checks whether a `lang:*` protocol tag is a valid Tier 1 language comprehension protocol tag.
 * @param tag Raw tag string starting with `lang:`.
 * @returns True if `tag` matches `lang:speak_all`, `lang:comprehend_all`, or `lang:speak_creature_type:<non-empty>`.
 */
export function isValidConsoleLangTag(tag: string): boolean {
  if (tag === CONSOLE_LANG_TAG.SpeakAll || tag === CONSOLE_LANG_TAG.ComprehendAll) return true;
  if (tag.startsWith(CONSOLE_LANG_TAG.SpeakCreatureTypePrefix)) {
    return tag.slice(CONSOLE_LANG_TAG.SpeakCreatureTypePrefix.length).trim().length > 0;
  }
  return false;
}
```

2. In `src/rulesets/dnd35e/constants/protocol_keys.constants.ts`, add `DND35E_CREATURE_TYPE_TAG`, `DND35E_SUBTYPE_TAG`, `DND35E_FEATURE_TAG`, `DND35E_STATUS_TAG`, expand `DND35E_ALIGNMENT_TAG` & `DND35E_TRAIT_TAG`, and export `VALID_DND35E_*_TAGS` Sets for validator parity:
```ts
/** Canonical D&D 3.5e creature type semantic tags (`type:*`). */
export const DND35E_CREATURE_TYPE_TAG = {
  Undead: 'type:undead',
  Construct: 'type:construct',
  Elemental: 'type:elemental',
  Outsider: 'type:outsider'
} as const;

/** Canonical D&D 3.5e creature subtype semantic tags (`subtype:*`). */
export const DND35E_SUBTYPE_TAG = {
  Incorporeal: 'subtype:incorporeal',
  Psionic: 'subtype:psionic',
  Good: 'subtype:good',
  Evil: 'subtype:evil',
  Cold: 'subtype:cold',
  Fire: 'subtype:fire',
  Shapechanger: 'subtype:shapechanger'
} as const;

/** Canonical D&D 3.5e engine-evaluated class feature semantic tags (`feature:*`). */
export const DND35E_FEATURE_TAG = {
  PoisonUse: 'feature:poison_use',
  Evasion: 'feature:evasion',
  ImprovedEvasion: 'feature:improved_evasion',
  UncannyDodge: 'feature:uncanny_dodge',
  ImprovedUncannyDodge: 'feature:improved_uncanny_dodge',
  DungeonCrasher: 'feature:dungeon_crasher',
  ChargingSmite: 'feature:charging_smite',
  PenetratingStrike: 'feature:penetrating_strike',
  DistractingAttack: 'feature:distracting_attack',
  SneakAttackPrefix: 'feature:sneak_attack_'
} as const;

/** Canonical D&D 3.5e active combat status semantic tags (`status:*`). */
export const DND35E_STATUS_TAG = {
  RageActive: 'status:rage_active',
  WhirlingFrenzyActive: 'status:whirling_frenzy_active',
  PoolWhirlingFrenzyActive: 'status:pool_whirling_frenzy_active',
  DecisiveStrikeAooActive: 'status:decisive_strike_aoo_active',
  DistractedFlanked: 'status:distracted_flanked'
} as const;

export const VALID_DND35E_ARMOR_TAGS: ReadonlySet<string> = new Set<string>(Object.values(DND35E_ARMOR_TAG));
export const VALID_DND35E_LOAD_TAGS: ReadonlySet<string> = new Set<string>(Object.values(DND35E_LOAD_TAG));
export const VALID_DND35E_ALIGNMENT_TAGS: ReadonlySet<string> = new Set<string>(Object.values(DND35E_ALIGNMENT_TAG));
export const VALID_DND35E_TRAIT_TAGS: ReadonlySet<string> = new Set<string>(Object.values(DND35E_TRAIT_TAG));
```

---

### Step 2: Sweep All 84 Remaining Raw Protocol Literals Across 26 Source Files

Replace every remaining raw `'trait:*'`, `'type:*'`, `'subtype:*'`, `'feature:*'`, `'status:*'`, `'rule:*'`, and `'armor:*'` literal across:
- `src/systems/corpse.system.ts` (`CONSOLE_SUBTYPE_TAG.Incorporeal`)
- `src/rulesets/dnd35e/combat/combat_acf_riders.ts` (17 literals -> `DND35E_ALIGNMENT_TAG.Evil`, `DND35E_TRAIT_TAG.*`, `DND35E_FEATURE_TAG.*`, `DND35E_STATUS_TAG.*`)
- `src/rulesets/dnd35e/semantic_tags.ts` & `src/rulesets/dnd35e/semantic_tags_context.ts` (`DND35E_CREATURE_TYPE_TAG.Construct`, `DND35E_SUBTYPE_TAG.Incorporeal`, `DND35E_TRAIT_TAG.*`, `DND35E_ARMOR_TAG.*`)
- `src/rulesets/dnd35e/combat/floor_hazard_resolver.ts`, `combat_exchange_phases.ts`, `combat_exchange_pipeline.ts`, `bull_rush_resolver.ts`, `charge_resolver.ts`, `invariant_enforcement.ts`, `breath_weapon_resolver.ts`, `attack_routine.ts`
- `src/rulesets/dnd35e/spatial/flanking_graph.ts`, `light_exposure.ts`
- `src/rulesets/dnd35e/modifiers/dag_resolver.ts`, `cartridge/dnd35e_dag_adapter.ts`, `cartridge/dnd35e_combat_adapter.ts`, `dnd35e_ruleset.ts`, `races.ts`, `templates.ts`
- `src/rulesets/dnd35e/magic/spell_cast_resolver.ts`, `spell_cast_effects.ts`, `counterspell_interrupt.ts`
- `src/rulesets/dnd35e/progression/ledger_features_spells.ts`, `builder/builder_draft_prereq_context.ts`, `builder/builder_prereq_proficiencies.ts`, `types/dnd35e_system.types.ts`

---

### Step 3: Migrate `hdTieredScaling` & `advancementRanges` to HD-by-HD Matrices (`hdScalingByHd` & `advancementByHd`)

1. **Schema Updates (`base_system.types.ts` & `creature_system.types.ts`):**
```ts
/** Zod schema for an explicit HD-by-HD monster advancement entry (`advancementByHd[hd]`). */
export const DnD35AdvancementHdEntrySchema = z.object({
  sizeCategory: SizeCategorySchema,
  crAdjustment: z.number().default(0)
});
export type DnD35AdvancementHdEntry = z.infer<typeof DnD35AdvancementHdEntrySchema>;

/** Zod schema for an explicit HD-by-HD template scaling entry (`hdScalingByHd[hd]`). */
export const DnD35TemplateHdMatrixEntrySchema = z.object({
  damageReduction: DnD35DamageReductionSchema.optional(),
  energyResistances: z.record(z.string(), z.number().int().nonnegative()).optional(),
  crAdjustment: z.number().optional()
});
export type DnD35TemplateHdMatrixEntry = z.infer<typeof DnD35TemplateHdMatrixEntrySchema>;
```
Replace `advancementRanges` with `advancementByHd: z.record(z.string(), DnD35AdvancementHdEntrySchema).default({})` on `DnD35ArchetypeSchema` and `DnD35RhdProgressionSchema`, and replace `hdTieredScaling` with `hdScalingByHd: z.record(z.string(), DnD35TemplateHdMatrixEntrySchema).default({})` on `DnD35TemplateSchema`.

2. **Canonical Template HD Matrix SPOC (`src/rulesets/dnd35e/templates.ts`):**
```ts
/**
 * Resolves the highest matching `hdScalingByHd` matrix entry for `effectiveTotalHd` (exact HD match,
 * or highest defined numeric HD key `<= effectiveTotalHd` for 20+ HD scaling).
 */
export function resolveTemplateHdMatrixEntry(
  template: DnD35Template,
  effectiveTotalHd: number
): DnD35TemplateHdMatrixEntry | undefined {
  const matrix = template.hdScalingByHd;
  if (!matrix) return undefined;
  const exact = matrix[String(effectiveTotalHd)];
  if (exact) return exact;
  let bestHd = -1;
  let bestEntry: DnD35TemplateHdMatrixEntry | undefined;
  for (const [hdStr, entry] of Object.entries(matrix)) {
    const hd = Number(hdStr);
    if (!Number.isNaN(hd) && hd <= effectiveTotalHd && hd > bestHd) {
      bestHd = hd;
      bestEntry = entry;
    }
  }
  return bestEntry;
}
```
Call `resolveTemplateHdMatrixEntry` in **both** `applyCreatureTemplate` and `syncAppliedTemplatesForTotalHd` so HD-scaled template `damageReduction` and `energyResistance` stay synchronized across level-ups and level drain.

3. **Canonical Monster Advancement Matrix Lookup (`src/rulesets/dnd35e/creature_advancement.ts`):**
```ts
  // 1. Determine target size category from explicit HD-by-HD advancementByHd matrix
  let targetSize: CreatureSizeCategory = archetype.sizeCategory;
  let rangeCrAdjustment = 0;

  const matrixEntry = archetype.advancementByHd?.[String(clampedTargetHd)];
  if (matrixEntry) {
    targetSize = matrixEntry.sizeCategory;
    rangeCrAdjustment = matrixEntry.crAdjustment;
  }
```

4. **Tier 3 JSON Updates:**
   - `public/data/rulesets/dnd35e/templates/celestial.json`: Convert `hdTieredScaling` to explicit `"1"`..`"20"` `hdScalingByHd` entries (`1–3`: Acid/Cold/Elec 5; `4–7`: Acid/Cold/Elec 5, DR 5/magic, CR +1; `8–11`: Acid/Cold/Elec 10, DR 5/magic, CR +2; `12–20`: Acid/Cold/Elec 10, DR 10/magic, CR +2).
   - `public/data/rulesets/dnd35e/templates/fiendish.json`: Remove erroneous `"evil"` from `addSubtypes` (leaving `["extraplanar"]` per SRD) and convert `hdTieredScaling` to explicit `"1"`..`"20"` `hdScalingByHd` entries (`1–3`: Cold/Fire 5; `4–7`: Cold/Fire 5, DR 5/magic, CR +1; `8–11`: Cold/Fire 10, DR 5/magic, CR +2; `12–20`: Cold/Fire 10, DR 10/magic, CR +2).
   - `public/data/rulesets/dnd35e/races/ogre.json`, `owlbear.json`, `wolf.json`: Convert `advancementRanges` to explicit per-HD `advancementByHd` maps (`ogre`: HD `5..7` Large/+1, `8..12` Huge/+2; `owlbear`: HD `6..8` Large/+0, `9..15` Huge/+2; `wolf`: HD `3` Medium/+0, `4..6` Large/+1), and remove unused empty `"advancementRanges": []` from the remaining `races/*.json` files.

---

### Step 4: Extended Validator Cross-Checks (`scripts/run-validator.ts`) & ESLint Guardrail (`.eslintrc.cjs`)

1. Remove non-canonical `"armor:restful"` from `public/data/rulesets/dnd35e/item_enhancements.json` line 416 (retaining `"trait:sleep_without_armor_fatigue"`).
2. In `scripts/run-validator.ts`, recursively scan `grantedTags`, `tags`, and `condition` (`selfTagsAll`, `selfTagsAny`, `selfTagsNone`, `targetTagsAll`, `targetTagsAny`, `targetTagsNone`, `effectTagsAll`, `effectTagsAny`, `effectTagsNone`) across all ruleset JSONs and validate any tag starting with:
   - `trait:` against `VALID_DND35E_TRAIT_TAGS`
   - `armor:` against `VALID_DND35E_ARMOR_TAGS`
   - `load:` against `VALID_DND35E_LOAD_TAGS`
   - `alignment:` against `VALID_DND35E_ALIGNMENT_TAGS`
   - `lang:` against `isValidConsoleLangTag`
   - `bypass:` against `VALID_DR_BYPASS_KEYS`
   Also update the `hdTieredScaling` DR bypass check in `scripts/run-validator.ts:700` to inspect `hdScalingByHd`.
3. In `.eslintrc.cjs`, add an override for `src/**/*.ts` (excluding `src/**/protocol_keys.constants.ts`) banning raw `'bypass:*'`, `'natural_limb:*'`, `'item_ability:*'`, and `'pool:*'` string literals via `no-restricted-syntax`:
```js
    {
      files: ['src/**/*.ts', 'src/**/*.tsx'],
      excludedFiles: ['src/**/protocol_keys.constants.ts'],
      rules: {
        'no-restricted-syntax': [
          'error',
          {
            selector: 'TSImportType',
            message: 'Inline import() types are banned (AGENTS.md §8). Import the type at the top of the file.'
          },
          {
            selector: 'Literal[value=/^(bypass|natural_limb|item_ability|pool):/]',
            message: 'Raw protocol string literals (bypass:*, natural_limb:*, item_ability:*, pool:*) are banned outside protocol_keys.constants.ts (AGENTS.md §5).'
          }
        ]
      }
    }
```

---

### Step 5: Authentic Live-Pipeline Tests (`tests/phase52_m199_protocol_hygiene.test.ts`) & 8-Stage Verification

1. Update `tests/currency_trade_and_campaign.test.ts:555` to use `hdScalingByHd` instead of `hdTieredScaling`.
2. Create `tests/phase52_m199_protocol_hygiene.test.ts` verifying:
   - **Celestial & Fiendish HD-by-HD Matrix & Live HD Re-Sync:** Applying `celestial` and `fiendish` at 3 HD, 6 HD, 10 HD (`DR 5/magic`, Resist 10), and 12+ HD (`DR 10/magic`, Resist 10), plus proving `syncAppliedTemplatesForTotalHd` upgrades DR from `5/magic` to `10/magic` and Resist from `5` to `10` when a companion/actor advances from 4 HD to 12 HD.
   - **Monster HD-by-HD Advancement Matrix (`wolf`, `ogre`, `owlbear`):** Advancing `wolf` (2 -> 3 Medium, 2 -> 4 Large), `ogre` (4 -> 6 Large, 4 -> 8 Huge), and `owlbear` (5 -> 7 Large, 5 -> 9 Huge) via `advanceMonsterByHitDice`.
   - **Protocol Key Registry Parity:** Verifying `VALID_DND35E_TRAIT_TAGS`, `VALID_DND35E_ARMOR_TAGS`, `VALID_DND35E_LOAD_TAGS`, `VALID_DND35E_ALIGNMENT_TAGS`, and `isValidConsoleLangTag`.
3. Run the complete 8-stage `./verify.sh` verification pipeline and update `docs/MILESTONES.md`, `docs/ARCHITECTURE.md`, and `docs/DECISIONS.md`.
