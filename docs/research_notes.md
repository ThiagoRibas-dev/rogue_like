# Research Notes — Task 255.2: Tome of Magic Full Catalogs, Engine Bridge, Base-Class Parity & Prestige Classes

> **Phase:** Phase 1 — Research Pass (Problem Space, Compendium Sync, SPOC Audit & Scope Confirmations)
> **Milestone Reference:** `docs/MILESTONES.md` — **Task 255.2** (Tome of Magic Full Catalogs: `vestiges/`, `shadow_mysteries/`, `truename_utterances/`, ToM Prestige Classes, and pruning all **9** `M255.2` allowlist rows for `binder`, `shadowcaster`, `truenamer`).
> **Compendium Sync Completed:** Generated **185** structured SRD markdown reference files + 3 `README.md` indexes from `srd.dndtools.org`:
> - `docs/dnd35e/corpus/compendium/vestiges/` (**51** vestiges: **47** non-Epic Levels 1–8 + **4** Epic)
> - `docs/dnd35e/corpus/compendium/shadow_mysteries/` (**69** entries: 9 Fundamentals + 21 Apprentice + 21 Initiate + 18 Master across 20 paths)
> - `docs/dnd35e/corpus/compendium/truename_utterances/` (**65** entries: 43 Evolving Mind L1–L6 + 10 Crafted Tool L1–L5 + 12 Perfected Map L1–L4)
> - Existing local compendium already covers all **3** base classes (`Binder.md`, `Shadowcaster.md`, `Truenamer.md`) and **57** Tome of Magic feats (`docs/dnd35e/corpus/compendium/feats/tome_of_magic/`).

---

## Phase 1 Research Checklist

- [x] **Console-First Composition & Anti-Silo Trade-Off Check** (§1)
- [x] **Existing Primitives & Fragmentation Audit (SPOC)** (§2)
- [x] **Three-Tier, Generic Mechanism & Polymorphic Unit Purity Check** (§3)
- [x] **Cascading Effects Map (`Upstream / Downstream / Lateral`)** (§4)
- [x] **Task-Specific Research Considerations *(Self-Extending)*** (§5 — 5 Tome of Magic domain traps analyzed)

---

## 1. Console-First Composition & Anti-Silo Decision Table

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Composition Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| **Shadow Mystery / Truename Utterance / Vestige effect delivery** (`alternate_magic_helpers.ts`) | Already uses Tier 1 `collectTargetsInScope` + `runValidatedAction`; Tier 2 has `capability_effect_bridge.ts` | Eliminates duplicate synthetic-spell + `applyResolvedSpellEffectsToTarget` loop so all 6 magic/martial subsystems share ONE Tier 2 execution & Antimagic SPOC | Do not lift D&D 3.5e SR / save / metamagic math into Tier 1 Console | **Consolidate in Tier 2** (`alternate_magic_helpers.ts` → `capability_effect_bridge.ts`) |
| **Active Vestige ability status projection** (`capability_status_source.ts`) | Extend Tier 2 leaf SPOC `resolveActiveStatusCapabilitySource` | Allows ongoing Vestige buffs/riders/immunities/Antimagic checks to project identically to Spells, Psionics, Maneuvers, Mysteries, and Utterances | Keep strictly acyclic in Tier 2; no Tier 1 schema bloat | **Extend Tier 2** (`capabilityKind: 'vestige_ability'`) |
| **Prestige advancement for Pact / Shadow / Truenaming** | Already generalized in Tier 2 `prestige_advancement.ts` (`pact_binding`, `shadow_magic`, `truenaming`) | Zero new Console primitives needed; wiring existing `resolvePrestigeAdvancementBonus` into `pact_magic_dag.ts`, `shadow_magic.ts`, `truename_magic.ts` unlocks all ToM PrCs automatically | Keep class-level math in Tier 2 Cartridge | **Wire existing Tier 2 SPOC** |
| **Multi-target same-type expansion** (`speak_unto_the_masses`) | Tier 1 `collectTargetsInScope` already collects radius targets | Tier 2 `truename_magic.ts` filters living targets sharing the primary target's creature-type tag (`type:*`) within 30 ft and adds `+2` DC per extra target | Creature-type tag semantics (`type:*`) & Truespeak DC math are D&D 3.5e-specific | **Compose Tier 2 over Tier 1 `collectTargetsInScope`** |
| **Binder / Recitation bonus feat selection & `knowledge_focus`** | Already generalized in Tier 2 `parameterizedChoice` (`classFeatureChoiceValues`) + `bonusFeatPool` | Reuses existing builder/level-up selection & DAG projection with zero new Console components | No Tier 1 changes needed | **Reuse existing Tier 2 JSON mechanisms** |

**Tier 1 Console Verdict:** **Zero new Tier 1 Console files or components needed.** All Tier 1 primitives (`runValidatedAction`, `collectTargetsInScope`, `StatusEffectsComponent`, `ResourcePoolComponent`, `ControllerLinkComponent`, `FieldComponent`) already exist and cover 100% of Tome of Magic mechanics.

---

## 2. Existing Primitives & Fragmentation Audit (SPOC)

### 2.1 Execution Bridge Duplication (`alternate_magic_helpers.ts` vs `capability_effect_bridge.ts`)
- **Current state:** `src/rulesets/dnd35e/magic/alternate_magic_helpers.ts` (`applyDeclarativeMagicEffects`, lines 113–283) builds its own `synthSpell` object literal and calls `applyResolvedSpellEffectsToTarget` directly.
- **Canonical SPOC:** `src/rulesets/dnd35e/capabilities/capability_effect_bridge.ts` (`buildSyntheticCapabilitySpell` + `executeUnifiedCapabilityEffects`) is already the canonical bridge used by Psionic Powers and Martial Maneuvers.
- **Fix:** Refactor `applyDeclarativeMagicEffects` to delegate effect construction and delivery through `executeUnifiedCapabilityEffects` (preserving SR penetration checks, `processDnD35eDamage`, and `hitCount`/`blockedBySrCount`/`noValidTarget` return contract so all existing Pact/Shadow/Truename tests stay 100% compatible).
- **Status Projection:** Extend `capability_status_source.ts` to also recognize `vestige:` / `pact:vestige:` status IDs (`capabilityKind: 'vestige_ability'`), matching the existing `shadow_mystery` and `truename_utterance` branches.

### 2.2 Prestige Advancement Disconnect
- `src/rulesets/dnd35e/progression/prestige_advancement.ts` already defines `'pact_binding'`, `'shadow_magic'`, and `'truenaming'` slots and dual-progression support (`advancedPrestigeTargets`).
- **Gap found:** None of the three ToM level resolvers currently add prestige advancement levels:
  - `resolveEffectiveBinderLevel` (`pact_magic_dag.ts:61`) only sums tracks with `pactBinderProfile`.
  - `resolveShadowcasterClassState` (`shadow_magic.ts:117`) only sums tracks with `shadowMagicProfile`.
  - `resolveTruenamerLevel` (`truename_magic.ts:102`) only sums tracks with `truenamerProfile`.
- **Fix:** Wire `resolvePrestigeAdvancementBonus` (from `prestige_advancement.ts`) into all three resolvers so *Anima Mage*, *Knight of the Sacred Seal*, *Tenebrous Apostate*, *Noctumancer*, *Child of Night*, *Master of Shadow*, *Shadowsmith*, *Bereft*, *Brimstone Speaker*, etc. advance EBL / Shadowcaster level / Truenamer level automatically with zero PrC-ID checks.

### 2.3 All 9 `M255.2` Allowlisted Base-Class Features (`docs/dnd35e/content_parity_allowlist.json`)
Every single one of the 9 allowlisted rows maps cleanly onto existing generic mechanisms:
1. `classes/binder.binder_bonus_feat` — Author the 8 Binder bonus feats from `docs/dnd35e/corpus/compendium/feats/tome_of_magic/` (`expel_vestige`, `favored_vestige`, `favored_vestige_focus`, `ignore_special_requirements`, `improved_binding`, `rapid_pact_making`, `rapid_recovery`, `skilled_pact_making`, `sudden_ability_focus`) and attach `bonusFeatPool` to `binder_bonus_feat`.
2. `classes/shadowcaster.fundamentals_of_shadow` — Wire declarative `scalingPoolContribution` / `grantedTags` / `ruleOverrides` backing the 3/day → unlimited-at-14th-level fundamentals progression already enforced by `SHADOW_MYSTERY_CATEGORY_UNITS.fundamental`.
3. `classes/truenamer.bonus_recitation_feat` — Author the 5 Recitation feats (`recitation_of_meditative_state`, `recitation_of_mindful_state`, `recitation_of_the_fortified_state`, `recitation_of_the_sanguine_state`, `recitation_of_vital_state`) and attach `bonusFeatPool`.
4. `classes/truenamer.truename_research` — Author `truename_research.json` (+2 Knowledge checks + truename research bonus) and attach `grantedFeats: ["truename_research"]`.
5. `classes/truenamer.knowledge_focus` — Wire via generic `parameterizedChoice` (Knowledge skill selection → `+3` untyped bonus).
6. `classes/truenamer.known_personal_truename` — Wire via `ruleOverrides` (`known_personal_truename: true`) + `grantedTags` consumed by `computeTruespeakDc` (`+4` Truespeak check bonus when speaking own personal truename).
7. `classes/truenamer.see_the_named` — Wire as declarative `poolAction` (`1/day`, Truespeak check scrying/sense reveal).
8. `classes/truenamer.sending_truename` — Wire as declarative `poolAction` (`3/day`, Truespeak check long-distance contact).
9. `classes/truenamer.speak_unto_the_masses` — Wire via `ruleOverrides` (`speak_unto_the_masses: true`) consumed in `reciteTruenameUtterance` (multi-target same-type expansion within 30 ft, `+2` DC per extra target beyond the first).

---

## 3. Three-Tier, Generic Mechanism & Polymorphic Unit Purity Check

- **Tier 1 Console:** Untouched (reuses `runValidatedAction`, `collectTargetsInScope`, `StatusEffectsComponent`, `ResourcePoolComponent`, `FieldComponent`, `ControllerLinkComponent`).
- **Tier 2 Cartridge:**
  - `SHADOW_MYSTERY_CATEGORY_UNITS` (`shadow_magic.ts`) and `TRUENAME_LEXICON_UNITS` (`truename_magic.ts`) already follow the self-contained polymorphic unit pattern (`unit.doThing(...)`).
  - `alternate_magic_helpers.ts` delegates through `capability_effect_bridge.ts`.
  - All 3 subsystem level resolvers consume `prestige_advancement.ts` generically.
  - Zero content-ID branches (zero `if (vestigeId === 'amon')`, zero `if (classId === 'anima_mage')`, zero `if (utteranceId === ...)`).
- **Tier 3 JSON Content:**
  - Extract `src/rulesets/dnd35e/system_content_tom_ids.ts` (mirroring `system_content_maneuver_ids.ts`) for `VESTIGE_IDS`, `SHADOW_MYSTERY_IDS`, `TRUENAME_UTTERANCE_IDS`.
  - Register new feats in `system_content_feat_ids_*.ts` and new PrCs in `system_content_class_ids.ts`.
- **"New Content Mod" Litmus Test:** Adding a brand-new custom Vestige, Shadow Mystery, Truename Utterance, or Pact/Shadow/Truenaming Prestige Class tomorrow requires **zero `.ts` edits** — pure JSON authoring only.

---

## 4. Cascading Effects Map (`Upstream / Downstream / Lateral`)

| Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| Refactor `applyDeclarativeMagicEffects` → `capability_effect_bridge.ts` | `pact_magic.ts`, `shadow_magic.ts`, `truename_magic.ts` | `spell_cast_effects.ts`, `dnd35e_combat_adapter.ts`, `StatusEffectsComponent` | Existing `m221*` / Tome of Magic tests must stay 100% green |
| Wire `prestige_advancement.ts` into ToM level resolvers | `builder_levelup_prereq_context.ts`, `character_builder.ts`, level-up ledger | `pact_magic_dag.ts` (EBL, max vestige level/slots), `shadow_magic.ts` (Spell→SLA→Su), `truename_magic.ts` (Truenamer CL) | ToM Prestige Classes (*Anima Mage*, *Noctumancer*, *Knight of the Sacred Seal*, etc.) |
| Add ~175–190 new JSONs (`vestiges/`, `shadow_mysteries/`, `truename_utterances/`, `feats/`, `classes/`) | `system_content_files.ts`, `system_content_tom_ids.ts`, `system_content_feat_ids_*.ts`, `system_content_class_ids.ts` | `run-validator.ts`, `audit-content-parity.ts`, `system_content.bundle.json` | `tests/scripts/audit_content_parity.test.ts` file count, `docs/dnd35e/CONTENT_PARITY_REPORT.md`, `content_parity_baseline.json`, `content_parity_allowlist.json` (-9 rows) |
| Add `vestige_ability` to `capability_status_source.ts` | `dnd35e_dag_adapter.ts`, `strike_on_hit_damage.ts` | Active vestige buff riders/immunities/Antimagic projection | `docs/ssot/ssot_dnd35e.json`, `docs/SSOT_DND35E.md`, primitive fingerprints |
| Keep `fortify_armour.json` ID (existing disk file) | `system_content_tom_ids.ts` | Existing tests/saves referencing `fortify_armour` remain unbroken | Compendium file `fortify_armor.md` notes legacy JSON ID `fortify_armour` |

---

## 5. Task-Specific Research Considerations *(Self-Extending)*

1. **`fortify_armour.json` vs `fortify_armor` Spelling:**
   - `public/data/rulesets/dnd35e/truename_utterances/fortify_armour.json` already exists on disk and is referenced in existing tests. Keeping its canonical ID as `fortify_armour` (while authoring the remaining 62 utterances with standard US spelling) avoids breaking existing tests/saves.
2. **Vestiges Scope — 31 Core *Tome of Magic* vs. All 47 Non-Epic SRD Vestiges (Levels 1–8):**
   - Our newly generated `docs/dnd35e/corpus/compendium/vestiges/` contains **51** vestiges: **31** core *Tome of Magic* vestiges (Levels 1–8), **16** non-Epic supplement/web vestiges (Dragon Magic, Cityscape, Web Enhancements — Levels 1–8), and **4** Epic vestiges (*Amun-her Khepeshef*, *Gaia*, *Tkhaluuljin*, *Zuriel*). `DnD35VestigeDefinitionSchema` caps `level` at `1..8`, so Epic vestiges are out of scope unless we extend the schema, whereas all **47** non-Epic vestiges fit natively.
3. **Tome of Magic Prestige Classes — Source & Scope:**
   - `srd.dndtools.org` does not host `prestigeTom/` pages (that folder was commented out in `hometreemenufile.html`). The 6 ToM PrCs explicitly named in `MILESTONES.md` are **Anima Mage**, **Noctumancer**, **Tenebrous Apostate**, **Knight of the Sacred Seal**, **Bereft**, and **Brimstone Speaker** (and the full book also has *Child of Night*, *Master of Shadow*, *Shadowsmith*, *Acolyte of the Ego*, *Disciple of the Word*, *Fiendbinder* = 12 total).
4. **Shadow Magic `castShadowMystery` Spell/SLA/Su Mode Fidelity & Path Prerequisites:**
   - `shadow_magic.ts` already enforces Dual MAD (Int cast gate, Cha Save DC), Spell→SLA→Su daily uses (`1/2/3`), `floor(distinctPaths / 2)` bonus feats, and duplicate mystery stacking. We must verify every authored Apprentice/Initiate/Master mystery sets exact `pathId`, `stepIndex` (`0, 1, 2`), and `prerequisiteMysteryId` so path-order unlocking works authentically across all 20 paths (60 path mysteries + 9 fundamentals = 69).
5. **Content Parity Audit Coverage for `vestiges/`, `shadow_mysteries/`, `truename_utterances/`:**
   - Need to verify during planning how `scripts/audit-content-parity/ruleset_checks.ts` evaluates `vestiges/`, `shadow_mysteries/`, and `truename_utterances/` so every authored entry classifies as `wired` (0 prose-only / 0 tag-or-schema / 0 missing-ref findings).

---

## 6. Open Confirmations Before Phase 2 Planning

1. **Vestiges catalog scope:** Author all **47 non-Epic vestiges (Levels 1–8)** from the SRD compendium (31 core *Tome of Magic* + 16 official Dragon/Cityscape/web vestiges), or strictly the **31 core *Tome of Magic* vestiges**?
2. **Tome of Magic Prestige Classes scope:** Author the **6 core PrCs** named in `MILESTONES.md` (*Anima Mage*, *Knight of the Sacred Seal*, *Tenebrous Apostate*, *Noctumancer*, *Bereft*, *Brimstone Speaker*) or all **12 ToM PrCs**?
3. **Existing `fortify_armour.json` ID:** Keep `fortify_armour` to preserve backward compatibility with existing tests/saves (recommended)?
