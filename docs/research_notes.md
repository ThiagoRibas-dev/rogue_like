# Milestone 245 — Phase 1 Research Notes: Skills, Skill Tricks & Alternate Subsystems Parity

**Status:** Phase 1 Complete — Awaiting User Confirmation (Gate 1)  
**Scope:** 129 JSON content files across 8 D&D 3.5e registries (`skills/`, `skill_tricks/`, `psionic_powers/`, `maneuvers/`, `soulmelds/`, `shadow_mysteries/`, `truename_utterances/`, `vestiges/`), their runtime resolvers, schemas, and `scripts/audit-content-parity/`.  
**Baseline:** `docs/dnd35e/content_parity_baseline.json` (14 automated M245 findings) + full manual RAW & runtime-wiring audit of all 129 files (+24 hidden runtime/RAW/schema gaps).

---

## 1. Executive Summary & Scope Inventory

| Registry | Files | Automated Findings | Hidden Runtime / RAW / Schema Gaps Found |
| --- | ---: | ---: | --- |
| `skills/` | 56 | 2 (`balance`, `knowledge_religion`) | 3 (`knowledge_religion` Turn Undead synergy unwired in `pool_ability_resolver.ts`; `search.json` non-RAW `knowledge_nature` synergy; `self:balancing` never emitted on slippery/narrow tiles) |
| `skill_tricks/` | 1 | 1 (`collector_of_stories`) | 0 (runtime is fully wired; scanner lacks `skill_trick:` dynamic prefix or JSON emits redundant `grantedTags`) |
| `psionic_powers/` | 42 | 7 (`adapt_body` ×3, `breathless` ×2, `brain_lock`, `microcosm`) | 5 (`adapt_body` erroneously halves ALL magic/psionic combat damage; `psychic_crush.saveModifierBonus: 4` never applied in `psionics_resolver.ts`; `breathless` `immunity:suffocation` not wired to drowning; `inflict_pain` partial save applies full duration instead of 1 rd; `psionics_resolver.ts:712` falsely tags `baseDamageDiceCount` powers with `damage_mode:nonlethal`; scanner misses `appliesStatusId`/`baseHealDiceCount`/`planarTransit`) |
| `maneuvers/` | 19 | 0 *(masked by scanner blind spot!)* | 9 (**CRITICAL:** `resolveEffectiveEnergyResistance` ignores DAG/stance/pact modifiers so `flame_s_blessing` & Binder `energy_resistance_5` NEVER apply; `punishing_stance` `"bonus_melee_damage_1d6"` is a dead tag; 4 strikes have empty `strikeProfile` — `leading_the_attack`, `vanguard_strike`, `stone_bones`, `mighty_throw`; 3 non-RAW strikes/stances — `sapphire_nightmare_blade`, `wolf_fang_strike`, `stonefoot_stance`; 0 White Raven stances exist for M244 feats) |
| `soulmelds/` | 4 | 0 | 4 (`girallon_arms` Arms bind lacks `rendProfile` + Totem bind grants 2 claws vs. RAW 4; `incarnate_avatar` Soul bind is prose-only + Lawful/Chaotic lack melee/ranged filter; `unicorn_horn` lists `brow` chakra with no `boundEffectsByChakra.brow`; `blink_shirt` Heart bind models 20% Blur vs. RAW 50% Displacement) |
| `vestiges/` | 2 | 4 (`amon` ×2, `naberius` ×2) | 4 (`amon` `senses:darkvision:60` dead tag + missing Ram Attack natural weapon; `naberius` `"faster_ability_healing"` dead unprefixed tag + `persuasive_words` prose/effect mismatch + missing Silver Tongue Take 10; `sourceOrigin: "third_party"`) |
| `shadow_mysteries/` | 3 | 0 | 3 (`arrow_of_dusk` deals lethal cold vs. RAW nonlethal; `life_fades` deals lethal negative with no fatigue vs. RAW nonlethal + fatigued; `sourceOrigin: "third_party"`) |
| `truename_utterances/` | 3 | 0 | 4 (`fortify_armour` gives `+2 AC` vs. RAW 25%/50% fortification; `fog_from_the_void` emits dead `env:obscuring_mist` tag + `alternate_magic_helpers.ts` cannot spawn spatial fields on empty tiles; `word_of_nurturing_minor` heals instantly vs. RAW Fast Healing 3 for 3 rds; `sourceOrigin: "third_party"`) |
| **Total** | **129** | **14** | **32 verified gaps across runtime, JSON, and scanner** |

---

## 2. Detailed Registry Audit (Verified Code vs. RAW)

### 2.1 Skills (`skills/`, 56 files) & Skill Tricks (`skill_tricks/`, 1 file)

1. **`skills/balance.json` — Automated `unknown_rule_key: retain_dex_to_ac_while_balancing`:**
   - `rankThresholdModifiers[0]` (`minRanks: 5`) declares both `grantedTags: ["trait:balance_uncanny_flat_footed"]` AND `ruleOverrides: [{ ruleKey: "retain_dex_to_ac_while_balancing", value: true }]`.
   - **Codebase Reality:** `skill_synergies.ts` (`evaluateSkillRankThresholdEffects`) only emits `modifiers` and `grantedTags` — it ignores `ruleOverrides`. Meanwhile, `dnd35e_dag_adapter.ts:1465-1466` ALREADY checks `mergedSelfTags.includes(DND35E_TRAIT_TAG.BalanceUncannyFlatFooted)` (`'trait:balance_uncanny_flat_footed'`) whenever `mergedSelfTags.includes('self:balancing')`.
   - **Lateral Finding:** Nothing in `src/` currently emits `'self:balancing'` when an actor occupies slippery/narrow hazard terrain (grep confirmed zero producers of `'self:balancing'`).
   - **Fix:** Remove the dead `retain_dex_to_ac_while_balancing` `ruleOverride` (keeping the canonical `trait:balance_uncanny_flat_footed` tag already wired into `dnd35e_dag_adapter.ts`), and optionally wire `semantic_tags_context.ts` / `floor_hazard_resolver.ts` to project `'self:balancing'` when standing on slippery/narrow balance-required tiles.

2. **`skills/knowledge_religion.json` — Automated `dead_tag_no_src_consumer` + Missing RAW Turning Synergy:**
   - `rankThresholdModifiers[0]` (`minRanks: 5`) emits dead tag `"skill_ranks_5plus:knowledge_religion"` with `modifiers: []`.
   - **Codebase Reality (`pool_ability_resolver.ts:485-489`):** `resolveTurnUndeadPool` computes `chaCheckMods = (dag?.statModifiers ?? []).filter((m) => m.targetStat === 'cha_check')` passing only `{ selfTags: dag?.selfTags ?? [] }` — it NEVER passes `effectTags: ['pool_action:turning']` and NEVER applies the PHB p. 78 `+2` Knowledge (religion) synergy bonus on turning checks!
   - **Fix:** Replace the dead tag in `knowledge_religion.json` with a declarative `StatModifier`: `{ id: "knowledge_religion_turning_synergy", target: "cha_check", value: 2, type: "untyped", condition: { effectTagsAny: ["pool_action:turning"] } }`, and pass `effectTags: ['pool_action:turning']` in `pool_ability_resolver.ts:487`. Zero hardcoded skill IDs in `.ts`.

3. **`skills/search.json` — Non-RAW Synergy:**
   - Declares `"synergyFromSkills": ["knowledge_nature", "knowledge_architecture"]`. Per PHB 3.5e p. 66, `Knowledge (nature)` gives synergy to `Survival`, NOT `Search`. Remove `"knowledge_nature"` from `search.json`.
   - **Verified Already Working:** `tumble.json` (`+1` dodge AC for `stance:fighting_defensively`, `+2` for `stance:total_defense` — exact PHB deltas), `knowledge_history.json` (`living_world_intel_skills.ts:218` awards `+2` bardic knowledge synergy), `handle_animal.json` (`lifecycle_resolver.ts:845` awards `+2` wild empathy synergy), `knowledge_dungeoneering.json` & `knowledge_nature.json` (conditional `env:underground` / `env:aboveground` tags emitted by `semantic_tags.ts:561-564`).

4. **`skill_tricks/collector_of_stories.json` — Automated `dead_tag_no_src_consumer`:**
   - **Codebase Reality:** Fully wired end-to-end! `monster_lore_tracker.ts:124` passes `effectTags: ['skill_use:monster_lore']`, `ledger_modifiers.ts` projects the `+5` modifier gated on `pool_active:skill_trick:collector_of_stories`, `skill_verb_helpers.ts:308-315` detects `sourcePath.startsWith('skill_trick:')`, and `monster_lore_tracker.ts:169-176` spends the per-encounter pool.
   - The scanner flagged `grantedTags: ["skill_trick:collector_of_stories"]` solely because `skill_trick:` is missing from `OPEN_DYNAMIC_TAG_PREFIXES` in `scripts/audit-content-parity/src_consumer_index.ts`. Add `'skill_trick:'` to `OPEN_DYNAMIC_TAG_PREFIXES` (consistent with `feat:`, `maneuver:`, `soulmeld:`, `psionic:`).

---

### 2.2 Psionic Powers (`psionic_powers/`, 42 files)

1. **`psionic_powers/adapt_body.json` — 3× Automated `dead_tag_no_src_consumer` + CRITICAL RAW Bug:**
   - Automated: dead tags `breath:water`, `breath:vacuum`, `environmental:adapted`.
   - **CRITICAL RAW BUG:** JSON sets `"halvesIncomingMagicOrPsionicDamage": true`, which applies *Intellect Fortress*'s status (`HalfMagicPsionicDamageStatusId`) for **1 hour/level**, halving ALL hostile spell and psionic combat damage! Per XPH p. 74, *Adapt Body* adapts the body to hostile environments: breathing water/vacuum, immunity to extreme ambient heat/cold (`-50°F` to `140°F`+ exposure), and halving continuous **environmental** energy damage (e.g., planar/ambient acid/fire/cold), NOT combat spells/powers.
   - **Fix:**
     - Replace `breath:water` & `breath:vacuum` with canonical `trait:water_breathing` & `trait:no_breathe` (already consumed by `breath.system.ts:46-48` & `dnd35e_ruleset.ts:493-494`).
     - Remove `"halvesIncomingMagicOrPsionicDamage": true`.
     - Replace `environmental:adapted` with canonical `trait:environmental_adapted` (registered in `DND35E_TRAIT_TAG` and consumed by `environmental_exposure.ts` to prevent extreme heat/cold/ambient exposure damage, and by `dnd35e_damage_processor.ts` to halve incoming damage tagged `'environmental'`).

2. **`psionic_powers/breathless.json` — 2× Automated `immunity_prefix_drift` + Unwired Suffocation Immunity:**
   - Declares `grantedTags: ["breathless_active", "immunity:suffocation", "immunity:inhaled_poison"]`.
   - `immunity:` is non-canonical prefix drift; `affliction_immunity.ts:65` expects `immune:inhaled_poison`, and `breath.system.ts` / `dnd35e_ruleset.ts:isActorImmuneToDrowning` check `trait:no_breathe` (not `immunity:suffocation`).
   - **Fix:** Replace with `["trait:no_breathe", "immune:suffocation", "immune:inhaled_poison"]`, and have `dnd35e_ruleset.ts:isActorImmuneToDrowning` also honor `immune:suffocation` / `immune:drowning`.

3. **`psionic_powers/brain_lock.json` & `microcosm.json` — Scanner False Positives (`prose_only_entry`):**
   - Both ARE wired in `psionics_resolver.ts` (`appliesStatusId: "dazed"` at line 865; `appliesStatusId: "helpless"` + `maxTargetHp: 100` at lines 689 & 865).
   - Scanner missed them because `scripts/audit-content-parity/ruleset_checks.ts:hasGeneralBackingMechanics()` omits `appliesStatusId`, `baseHealDiceCount`, and `planarTransit` from `directKeys`.
   - RAW enhancement opportunity: `brain_lock.json` can include XPH `+2 PP -> +1 save DC` augmentation.

4. **Hidden Psionic Runtime/RAW Bugs Found Across Remaining 38 Powers:**
   - **`psychic_crush.json` (`saveModifierBonus: 4`):** `DnD35PsionicPowerSchema` declares `saveModifierBonus` (line 71) and `psychic_crush.json` sets it to `4` (XPH p. 126: target gets `+4` bonus on Will save), **but `psionics_resolver.ts:728` NEVER adds `power.saveModifierBonus` to `saveModifier`!** Direct RAW bug.
   - **`inflict_pain.json` (Partial Save Duration):** `saveEffect: "partial"` (XPH p. 113: failed save = `-4` for `1 rd/level`; successful save = `-4` for `1 round`). `psionics_resolver.ts:741-775` currently applies full `effDurationRounds` even when `saveRes.success === true`. Add declarative `partialSaveDurationRounds?: number` on `DnD35PsionicPowerSchema` so partial-save debuffs shorten to `1` round on success!
   - **`psionics_resolver.ts:712` (`damage_mode:nonlethal` mis-tag):** Checks `power.damageDice === undefined` instead of checking whether the power deals any lethal damage (`scaled.damageDiceCount === 0 && power.damageDice === undefined`), falsely tagging `mind_thrust`, `energy_current`, `ultrablast`, etc. as `damage_mode:nonlethal` during save resolution.

---

### 2.3 Martial Maneuvers (`maneuvers/`, 19 files) — Highest-Impact Hidden Defects

> **Why the scanner reported 0 findings here:** `ruleset_checks.ts:hasGeneralBackingMechanics()` treats `{ bypassesAllDrAndHardness: false, allowStructuralTarget: false }` as a non-empty `strikeProfile` object, falsely marking 4 completely empty strikes as "wired", and ignores unprefixed dead tags like `"bonus_melee_damage_1d6"`.

1. **CRITICAL GLOBAL BUG — `energy_resistance:<elem>` from Stances & Pact Augmentations NEVER Applies (`flame_s_blessing.json` + Binder `energy_resistance_5`):**
   - `dnd35e_dag_adapter.ts:1075-1089` injects `activeStanceDef.stanceProfile.modifiers` and `pactContrib.modifiers` into `dag.statModifiers` (NOT `dndData.statModifiers`).
   - `resolveEffectiveEnergyResistance(dndData)` (`invariant_scaling.ts:491-513`), called in `dnd35e_damage_processor.ts:166`, `combat_exchange_phases.ts:320`, `retaliation_resolver.ts:244`, and `environmental_exposure.ts:122`, ONLY scans `dndData.statModifiers`, ignores `mod.condition`, and takes `Math.max` per modifier rather than resolving typed/conditional stacks!
   - **RAW for `flame_s_blessing.json` (ToB p. 53):** Tumble ranks `4+` → Fire Resistance 5; `9+` → 10; `14+` → 20; `19+` → Fire Immunity (`immune:fire`). Currently JSON has base 5 + Tumble 5+ `+5`, and **neither works at runtime**.
   - **SPOC Fix:** Upgrade `resolveEffectiveEnergyResistance(dndData, dagModifiers?, selfTags?)` to evaluate conditional `energy_resistance:<elem>` modifiers from `dagModifiers` (resolving via typed stacking or highest-per-threshold) and pass `defenderDag.statModifiers` + `defenderDag.selfTags` from all 4 callers; add conditional `rankThresholdModifiers` / `skillRanksGte` or `skill:tumble_ranks` threshold support for ToB's `4 / 9 / 14 / 19` Tumble ladder (note: `flame_s_blessing` already uses `selfTagsAll: ["skill_ranks_5plus:tumble"]` — verify what tags `skill_synergies.ts` emits or add declarative `minSkillRanks?: Record<string, number>` on `ModifierConditionSchema`!).

2. **CRITICAL HIDDEN BUG — `punishing_stance.json`:**
   - Applies `-2` AC and grants `"bonus_melee_damage_1d6"`, which has **ZERO consumers in `src/`**! Players entering *Punishing Stance* suffer `-2 AC` and receive **0 bonus damage**.
   - **Fix:** Add declarative `extraMeleeDamageDice?: string` (or reuse `weaponStrikeRiders` / `bonusMeleeDamageDice` on `DnD35ManeuverStanceProfileSchema`) consumed in `strike_on_hit_damage.ts`, and remove the dead tag.

3. **FOUR Completely Unwired Strikes (Empty `strikeProfile`):**
   - **`leading_the_attack.json` (ToB p. 91):** On hit, allies gain `+4` morale bonus on attack rolls against the struck foe for 1 round.
   - **`vanguard_strike.json` (ToB p. 61):** On hit, allies gain `+4` untyped bonus on melee and ranged attack rolls against the struck target for 1 round.
   - **`stone_bones.json` (ToB p. 84):** On hit (while standing on solid ground), initiator gains `DR 5/adamantine` for 1 round.
   - **`mighty_throw.json` (ToB p. 73):** Melee touch attack + opposed trip check (`+4` bonus, using Str or Dex) → throws foe up to 10 ft + prone!

4. **THREE Partially-Wired / Non-RAW Maneuvers:**
   - **`sapphire_nightmare_blade.json` (ToB p. 65):** Currently unconditionally deals `+1d6` and applies `flat_footed` *after* the hit. RAW: pre-attack Concentration check vs. target AC → on success, target is flat-footed against this strike AND `+1d6` damage; on failure, `-2` attack penalty and no extra damage.
   - **`wolf_fang_strike.json` (ToB p. 90):** Currently single strike `+1d6`. RAW: while wielding two weapons, make one attack with main hand and one with off-hand at `-2` penalty as a single standard action.
   - **`stonefoot_stance.json` (ToB p. 85):** Missing `+2` bonus on Strength checks (`target: "str_check"`), and `targetTagsAny: ["size:large", ...]` hardcodes Medium assumption (a Small initiator facing a Medium foe should also qualify — e.g., `targetLargerThanSelf` or relative size comparison).
   - **`child_of_shadow.json` (ToB p. 76):** Verified `concealment` stat modifier IS wired in `dag_resolver.ts:483`! Only RAW nuance: ToB requires having moved 10+ ft during the turn (currently always active while in stance).

5. **M244 Cross-Registry Handoff Note:**
   - M244 wired `feats/white_raven_defense.json` and `feats/song_of_the_white_raven.json`, which require being in a **White Raven stance**. Currently `maneuvers/` contains 0 White Raven stances (only `leading_the_attack.json` strike). Authoring 1 Level 1 White Raven stance (`leading_the_charge.json`, ToB p. 91: allies within 60 ft add initiator level to charge damage) would close that live-play loop.

---

### 2.4 Soulmelds (`soulmelds/`, 4 files)

1. **`girallon_arms.json` (MoI p. 68):**
   - `arms` chakra bind promises *"Rend additional claw damage when both claws hit"* + Climb bonus, yet `boundEffectsByChakra.arms` has NO `rendProfile`. `DnD35SoulmeldChakraBindEffectSchema` lacks `rendProfile`, and `dnd35e_combat_adapter.ts:335-340` only reads `rendProfile` from `collectActorEffectBundles`, not `incarnumContrib`.
   - `totem` bind currently grants 2 secondary claws (`1d4`); RAW MoI p. 68 grants **4 claws** (2 primary + 2 secondary, or 1 primary + 3 secondary).
2. **`incarnate_avatar.json` (MoI p. 71):**
   - `soul` chakra bind has `description` (*"Grants immunity to spells and effects of the opposed alignment..."*) and **ZERO mechanical fields** (prose-only).
   - `shapedBundle` applies Lawful/Chaotic `attack` bonuses to ALL attacks rather than scoping Lawful to melee (`effectTagsAny: ["melee"]`), Chaotic to ranged (`effectTagsAny: ["ranged"]`), and Evil to melee damage (`effectTagsAny: ["melee"]`).
3. **`unicorn_horn.json` (MoI p. 91):**
   - Declares `chakras: ["totem", "brow"]` but `boundEffectsByChakra` omits `brow` entirely! RAW Brow bind grants *Detect Evil* (`senses:detect_evil`) + Magic Circle/Protection vs Evil style deflection/resistance or enhanced healing.
4. **`blink_shirt.json` (MoI p. 60):**
   - Cleanly wired (`totem`: `move` action override; `heart`: `miss_chance: 20` + `trait:blurred`). Note RAW Heart bind grants 50% Displacement (`miss_chance: 50`) rather than 20% Blur — easy one-line RAW alignment if desired.

---

### 2.5 Vestiges (`vestiges/`, 2 files)

1. **`vestiges/amon.json` (ToM p. 22) — 2× Automated Findings + Missing Ram Attack:**
   - Automated: `senses:darkvision:60` (`dead_senses_tag` — `sense_resolver.ts:103` reads `sense_range:darkvision` `StatModifier`, NOT `senses:darkvision:60`!) and `vestige:amon` (`dead_tag_no_src_consumer` — `vestige:` missing from `OPEN_DYNAMIC_TAG_PREFIXES`).
   - **Hidden Missing Ability:** Description promises `"granting Darkvision, Ram Attack, and Fire Breath"`, yet **Ram Attack** (`1d6` natural gore/ram weapon, `+1d8` on charge when sign is not suppressed) is completely absent! `DnD35VestigeDefinitionSchema` lacks `grantedNaturalWeapons` (whereas `incarnum.ts` + `dnd35e_dag_adapter.ts:1571` already feed `grantedNaturalWeapons` into `buildActorNaturalWeaponLimbs`).
   - `sourceOrigin: "third_party"` (Tome of Magic is WotC `non_srd`).

2. **`vestiges/naberius.json` (ToM p. 42) — 2× Automated Findings + Dead `faster_ability_healing` + Prose Mismatch:**
   - Automated: `vestige:naberius`, `vestige:naberius_silver_tongue` (`dead_tag_no_src_consumer`).
   - **Hidden Dead Unprefixed Tag:** `grantedTags` includes `"faster_ability_healing"` which has **ZERO consumers in `src/`**! RAW ToM p. 42: heals `1` point of ability damage per round and `1` point of ability drain per hour. `dnd35e_lifecycle_adapter.ts:420-478` already runs turn-start `fast_healing` via `StatModifier` — adding a declarative `StatModifier` target `ability_damage_healing_per_round` (and `ability_drain_healing_per_hour` in hourly/rest recovery) wires this cleanly with zero vestige-ID checks!
   - **Prose vs. Effect Mismatch:** `persuasive_words` description says `"+2 bonus on Will saves & social poise"`, while its `effectBundle` grants `+2 enhancement to cha` (no Will save bonus; also RAW *Persuasive Words* is *Command* as a spell-like ability or Diplomacy/Bluff boost). And RAW *Silver Tongue* grants Take 10 on Diplomacy/Bluff even under stress (`DND35E_RULE_KEY.AllowTake10UnderStress` or skill-scoped rule).
   - Modifier targets `"skill_diplomacy"` / `"skill_bluff"` work in `skill_synergies.ts:218`, though canonical format is `"skill:diplomacy"` / `"skill:bluff"`.

---

### 2.6 Shadow Mysteries (`shadow_mysteries/`, 3 files) & Truename Utterances (`truename_utterances/`, 3 files)

1. **`shadow_mysteries/arrow_of_dusk.json` (ToM p. 142):**
   - Prose says `"2d4 nonlethal/shadow damage"`, unit uses `damageType: "cold"` (lethal cold). RAW: ranged touch ray dealing `2d4` **nonlethal** damage (`damageMode: 'nonlethal'`).
2. **`shadow_mysteries/life_fades.json` (ToM p. 147):**
   - Prose says `"1d6 damage per caster level (max 5d6)"`, unit uses lethal `negative` with no fatigue. RAW: `1d6` **nonlethal** damage/CL (max `5d6`) + **fatigued** on failed Fort save (Fort partial: half nonlethal, no fatigue).
3. **`shadow_mysteries/steel_shadows.json` (ToM p. 151):**
   - Cleanly wired (`+3` armor AC, `+3` shield AC, 10 min/level). `sourceOrigin` is `"third_party"` (WotC `non_srd`).
4. **`truename_utterances/fortify_armour.json` (ToM p. 253):**
   - Currently gives `+2 enhancement` to AC (`target: "ac"`). RAW ToM p. 253: grants **light fortification** (`target: "fortification", value: 25`, or `50` with Truespeak +10), NOT `+2 AC`! `fortification` is already a canonical stacking-engine `StatModifier` target.
5. **`truename_utterances/fog_from_the_void.json` (ToM p. 252):**
   - `effectBundle.grantedTags` puts `"env:obscuring_mist"` on targets — **ZERO consumers in `src/`**!
   - **Runtime Discovery (`alternate_magic_helpers.ts:136-152`):** `applyDeclarativeMagicEffects` exits early with `"No Target"` if no entity occupies `targetPos`, and never dispatches `spawn_field` units! Wiring `spawn_field` dispatch in `alternate_magic_helpers.ts` (reusing `spell_cast_effects.ts` / `field.system.ts`) lets *Fog from the Void* spawn an actual fog spatial field (20% / 50% concealment) at any targeted tile, even empty ones!
6. **`truename_utterances/word_of_nurturing_minor.json` (ToM p. 251):**
   - Normal form declares `duration: "3 rounds"` with an instant `1d6+2` `healing` unit (ignoring the 3-round duration!). RAW ToM p. 251: grants **Fast Healing 3** for 3 rounds! `dnd35e_lifecycle_adapter.ts:423` ALREADY ticks `fast_healing` `StatModifier` every turn — switching to `effectBundle: { modifiers: [{ target: "fast_healing", value: 3, type: "untyped" }] }` makes it 100% RAW with zero new engine code!

---

## 3. Generalization & Anti-Silo Decision Table

| Feature / Silo | Candidate Console / Cartridge Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| Stance & Pact `energy_resistance:<elem>` (`flame_s_blessing`, Binder `energy_resistance_5`) | Upgrade SPOC `resolveEffectiveEnergyResistance(dndData, dagModifiers?, selfTags?)` in `invariant_scaling.ts` | Eliminates permanent bug where ANY DAG-projected resistance (stances, pact augmentations, active buffs, items, feats) is silently dropped across combat, retaliation, and environmental exposure. | Keep D&D 3.5e typed stacking / energy-type semantics in Tier 2 Cartridge (`invariant_scaling.ts`), NOT Tier 1 Console; do not cache mutable maps on `GameState`. | **Generalize in Tier 2 SPOC** |
| Naberius `"faster_ability_healing"` | Declarative `StatModifier` targets `ability_damage_healing_per_round` & `ability_drain_healing_per_hour` consumed in `dnd35e_lifecycle_adapter.ts` & `rest_recovery.ts` | Any vestige, spell (*Healthful Rest*), feat, template, or magic item can grant accelerated ability-damage/drain healing with zero content-ID checks. | Ability damage/drain dictionaries live on `DnD35EntityData` (Tier 2), so keep tick resolver in `dnd35e_lifecycle_adapter.ts` alongside `fast_healing` rather than Tier 1 Console. | **Generalize via Tier 2 `StatModifier`** |
| Amon Ram Attack + Girallon Arms Rend (`grantedNaturalWeapons` & `rendProfile`) | Extend `DnD35EffectBundle` / Pact & Incarnum DAG contributions to project `grantedNaturalWeapons` and `rendProfile` through existing SPOCs (`buildActorNaturalWeaponLimbs`, `dnd35e_combat_adapter.ts`) | Unifies natural weapon & rend projection across racial chassis, soulmelds, vestiges, spells, and templates without duplicating limb/rend builders. | Do not invent a new Tier 1 limb schema; reuse existing `DnD35NaturalWeaponDefinition` and `DnD35RendProfile` already wired in `dnd35e_dag_adapter.ts` and `dnd35e_combat_adapter.ts`. | **Reuse & Extend Tier 2 Projection** |
| Empty/Non-RAW ToB Strikes & Stances (`punishing_stance`, `leading_the_attack`, `vanguard_strike`, `stone_bones`, `mighty_throw`, `sapphire_nightmare_blade`, `wolf_fang_strike`) | Declarative fields on `DnD35ManeuverStrikeProfileSchema` & `DnD35ManeuverStanceProfileSchema` (`extraMeleeDamageDice`, `onHitTargetAllyAttackBonus`, `onHitSelfDr`, `onHitTripThrow`, `preAttackSkillCheck`, `dualWeaponStrike`) | Every future ToB maneuver (hundreds across 9 disciplines: Crusader/Swordsage/Warblade) uses these exact 6 primitives declaratively via JSON with zero maneuver-ID switches. | Keep martial maneuver initiation inside Tier 2 `maneuver_resolver.ts` + `strike_on_hit_damage.ts`; do not bloat Tier 1 `CombatSystem` with D&D-specific ToB fields. | **Generalize in Tier 2 Maneuver Schema** |
| `adapt_body` & `breathless` breathing/environmental protection | Reuse Tier 1 Console `BreathComponent` (`trait:water_breathing`, `trait:no_breathe`) + Tier 2 `trait:environmental_adapted` in `environmental_exposure.ts` & `dnd35e_damage_processor.ts` | Tier 1 `breath.system.ts` already handles drowning/vacuum via `trait:no_breathe` / `trait:water_breathing`; adding `trait:environmental_adapted` gives spells (*Endure Elements*, *Planar Adaptation*), powers, and races shared environmental damage halving. | Do not merge combat spell-resistance/half-magic-damage (`Intellect Fortress`) with ambient environmental adaptation — keep those orthogonal! | **Reuse Tier 1 + Extend Tier 2 Tag** |
| `fog_from_the_void` spatial field spawning in alternate magic | Add `spawn_field` unit support (including empty-tile targeting) to shared `alternate_magic_helpers.ts` reusing `spell_cast_effects.ts` / `field.system.ts` | Unblocks ALL Shadow Mysteries, Truename Utterances, and Pact abilities that conjure fog, darkness, or zones without duplicating field-spawn code. | Keep spatial field simulation inside existing Tier 1 `FieldComponent` / `field.system.ts`; `alternate_magic_helpers.ts` only delegates unit creation. | **Reuse Tier 1 Field via Tier 2 Helper** |
| Conditional skill-rank thresholds (`flame_s_blessing` Tumble 4/9/14/19, `stonefoot_stance` larger foe) | Optional `minSkillRanks?: Record<string, number>` and `targetLargerThanSelf?: boolean` on `ModifierConditionSchema` (evaluated in `semantic_tags.ts` / `stacking_engine.ts`) | Eliminates ad-hoc `skill_ranks_5plus:<skill>` tag sprawl and hardcoding Medium size in JSON conditions; works for any feat, stance, prestige class, or item. | Evaluate purely from `dndData.skillRanks` and `size` already in DAG context; zero hot-loop Zod parsing or extra component storage. | **Generalize in Tier 2 Condition Evaluator** |

---

## 4. Existing Primitives & Fragmentation Audit (SPOC)

| Operation / Concern | Canonical SPOC Owner | Current Fragmentation / Bypass Found | Planned Consolidation |
| --- | --- | --- | --- |
| Effective energy resistance | `resolveEffectiveEnergyResistance` (`invariant_scaling.ts:491`) | Reads only `dndData.statModifiers`, ignores `dag.statModifiers` & `mod.condition`, uses `Math.max` per entry — silently drops `flame_s_blessing` & Binder `energy_resistance_5`. | Pass `dagModifiers` & `selfTags` from all 4 callers (`dnd35e_damage_processor.ts`, `combat_exchange_phases.ts`, `retaliation_resolver.ts`, `environmental_exposure.ts`). |
| Sensory range / Darkvision | `resolveActorEffectiveSensoryProfile` (`sense_resolver.ts:103`) | `vestiges/amon.json` used legacy dead tag `senses:darkvision:60` instead of canonical `sense_range:darkvision` `StatModifier`. | Emit `StatModifier { target: "sense_range:darkvision", value: 60 }` from `amon.json`. |
| Drowning / Suffocation immunity | `isActorImmuneToDrowning` (`dnd35e_ruleset.ts:493`) & `breath.system.ts:46` | `adapt_body` used `breath:water`/`breath:vacuum`; `breathless` used `immunity:suffocation`. Neither matched `trait:no_breathe` / `trait:water_breathing` / `immune:suffocation`. | Migrate JSONs to canonical `trait:no_breathe`, `trait:water_breathing`, `immune:suffocation`, `immune:inhaled_poison`; honor `immune:suffocation` in `isActorImmuneToDrowning`. |
| Natural weapon limbs & Rend | `buildActorNaturalWeaponLimbs` (`dnd35e_dag_adapter.ts:1571`) & `dnd35e_combat_adapter.ts:335` | Incarnum projects `grantedNaturalWeapons` but not `rendProfile`; Pact Magic projects neither (blocking Amon Ram Attack & Girallon Arms Rend). | Pipe both `grantedNaturalWeapons` and `rendProfile` from Incarnum & Pact DAG contributors into existing SPOCs. |
| Turn Undead Charisma check | `resolveTurnUndeadPool` (`pool_ability_resolver.ts:485`) | Resolves `cha_check` modifiers with empty `effectTags`, bypassing Knowledge (religion) +2 synergy. | Pass `effectTags: ['pool_action:turning']` and author declarative `StatModifier` in `knowledge_religion.json`. |
| Turn-start healing ticks | `onTurnStart` (`dnd35e_lifecycle_adapter.ts:420-478`) | Already ticks `fast_healing` `StatModifier` & regeneration; nothing ticks `faster_ability_healing`. | Add declarative `ability_damage_healing_per_round` `StatModifier` tick right next to `fast_healing` (and hourly drain healing in `rest_recovery.ts` / hourly recovery). |
| Psionic power saves & partial duration | `executePsionicPower` (`psionics_resolver.ts:680-875`) | Never applies `power.saveModifierBonus` (`psychic_crush`); never shortens partial-save debuff duration (`inflict_pain`); mis-tags `damage_mode:nonlethal`. | Fix all 3 inside `executePsionicPower` SPOC. |
| Alternate magic declarative dispatch | `applyDeclarativeMagicEffects` (`alternate_magic_helpers.ts:130`) | Cannot dispatch `spawn_field` units or target empty tiles (`fog_from_the_void`), and ignores `damageMode: 'nonlethal'` if not passed through. | Route `spawn_field` units before empty-target abort, reusing `spell_cast_effects.ts` field spawning. |
| Martial strike/stance execution | `executeDnD35eManeuverInitiation` (`maneuver_resolver.ts`) & `strike_on_hit_damage.ts` | `punishing_stance` tag ignored; 4 strikes have empty `strikeProfile`; 3 maneuvers ignore RAW mechanics. | Add declarative stance/strike fields evaluated inside `strike_on_hit_damage.ts` and `maneuver_resolver.ts`. |
| Parity scanner detection | `scripts/audit-content-parity/{ruleset_checks,src_consumer_index}.ts` | Misses `appliesStatusId`/`baseHealDiceCount`/`planarTransit`; treats empty-defaults `strikeProfile` as wired; omits `skill_trick:` and `vestige:` from `OPEN_DYNAMIC_TAG_PREFIXES`. | Tighten `hasGeneralBackingMechanics` to check populated strike fields, add missing psionic keys, register `skill_trick:` and `vestige:` dynamic prefixes. |

---

## 5. Three-Tier & Declarative Purity Check ("New Content Mod" Litmus Test)

> **Test:** *"If a campaign author adds a brand-new JSON entry tomorrow with any of these behaviors (a new skill turning synergy, a new vestige with a gore attack + fast ability healing, a new ToB stance with bonus melee dice + Tumble-scaled resistance, a new ally-marking or trip-throwing strike, a new fog-conjuring utterance), will they have to edit a `.ts` file?"*

- **Tier 1 Console (`src/systems/`, `src/core/`):** Unchanged except reusing existing `BreathComponent` tags (`trait:no_breathe`, `trait:water_breathing`) and `FieldComponent` spatial zones. Zero D&D 3.5e leakage.
- **Tier 2 Cartridge (`src/rulesets/dnd35e/`):** Consumes strictly generic protocol keys, `StatModifier` targets (`energy_resistance:*`, `sense_range:*`, `fast_healing`, `ability_damage_healing_per_round`, `fortification`, `cha_check`), semantic tags (`trait:environmental_adapted`, `pool_action:turning`, `immune:suffocation`), and schema fields (`saveModifierBonus`, `partialSaveDurationRounds`, `grantedNaturalWeapons`, `rendProfile`, `extraMeleeDamageDice`, `onHitTargetAllyAttackBonus`, `onHitSelfDr`, `onHitTripThrow`, `preAttackSkillCheck`, `dualWeaponStrike`). **Zero content-ID branches (`id === 'amon'`, `id === 'punishing_stance'`, etc.).**
- **Tier 3 Content (`public/data/rulesets/dnd35e/*.json`):** All 129 files express mechanics purely through canonical schemas and tags. **Passes the "New Content Mod" Litmus Test 100%.**

---

## 6. Cascading Effects Matrix

| Planned Change | Upstream (Callers / Authors / Fixtures) | Downstream (Renderers / Serializers / Consumers) | Lateral (Sibling JSONs / Validator / Tests / Docs) |
| --- | --- | --- | --- |
| `resolveEffectiveEnergyResistance(dndData, dagModifiers?, selfTags?)` | 4 callers (`dnd35e_damage_processor.ts`, `combat_exchange_phases.ts`, `retaliation_resolver.ts`, `environmental_exposure.ts`) pass optional DAG mods & tags (backward-compatible default). | Combat damage log & sheet energy-resistance display automatically reflect stances & pact augmentations. | Fixes Binder `energy_resistance_5` pact augmentation simultaneously with `flame_s_blessing`; add live-pipeline test for both. |
| `trait:environmental_adapted` + removing `halvesIncomingMagicOrPsionicDamage` on `adapt_body` | `psionic_powers/adapt_body.json`, `protocol_keys.constants.ts`. | `environmental_exposure.ts` skips ambient heat/cold hazards; `dnd35e_damage_processor.ts` halves `'environmental'`-tagged damage without touching combat spells. | Ensure `intellect_fortress.json` (which legitimately uses `halvesIncomingMagicOrPsionicDamage: true`) remains untouched and tested. |
| `ability_damage_healing_per_round` & `grantedNaturalWeapons` on Vestiges / `rendProfile` on Soulmelds | `pact_magic_system.types.ts`, `incarnum_system.types.ts`, `pact_magic_dag.ts`, `incarnum.ts`. | `dnd35e_dag_adapter.ts` builds Amon's Ram Attack natural limb; `dnd35e_combat_adapter.ts` triggers Girallon Arms Rend; `dnd35e_lifecycle_adapter.ts` heals ability damage on turn start. | Pure additive optional Zod fields -> 100% backward-compatible with saved campaigns and editor forms. |
| Declarative ToB Strike/Stance schema extensions (`maneuver_system.types.ts`) | `maneuvers/*.json` (7+ files), `maneuver_resolver.ts`, `strike_on_hit_damage.ts`. | `leading_the_attack` / `vanguard_strike` apply ally-facing attack-bonus debuff status; `stone_bones` applies 1-round `DR 5/adamantine` buff; `mighty_throw` calls existing trip/displacement SPOCs; `wolf_fang_strike` executes dual-weapon exchange. | Tighten `ruleset_checks.ts` so empty `strikeProfile` is caught as `prose_only_entry` going forward; update `content_parity_baseline.json`. |
| `alternate_magic_helpers.ts` `spawn_field` & nonlethal damage handling | `truename_utterances/fog_from_the_void.json`, `shadow_mysteries/{arrow_of_dusk,life_fades}.json`. | Spawns real `FieldComponent` fog zone on empty or occupied tiles; deals nonlethal damage routed into `dndData.nonlethalDamage` (knockout/staggered lifecycle). | Check `applyResolvedSpellEffectsToTarget` to ensure nonlethal damage mode & Fort-partial fatigue work cleanly when invoked from alternate magic. |
| `knowledge_religion.json` turning synergy + `balance.json` cleanup + `search.json` fix | `pool_ability_resolver.ts` (`effectTags: ['pool_action:turning']`), `skills/*.json`. | Turning checks automatically include `+2` at 5+ ranks of Knowledge (religion); character sheet & synergy breakdown remain accurate. | Verify `skills` validator & existing Turning / Balance unit tests do not assert the old broken `+0` or non-RAW `knowledge_nature -> search` synergy. |
| Scanner updates (`ruleset_checks.ts`, `src_consumer_index.ts`) | `scripts/run-validator.ts` / `audit-content-parity`. | 0 M245 findings in `content_parity_baseline.json`; prevents future empty-`strikeProfile` regressions. | Re-run parity audit script across full repository to confirm no false-positive explosions on other registries. |

---

## 7. Task-Specific Research Considerations *(Self-Extending)*

1. **Antimagic Field (AMF) & Psionic/Su/Sp Suppression Parity:**
   - *Checked:* `pact_magic_dag.ts`, `incarnum.ts`, `shadow_magic.ts`, `truename_magic.ts`, and `maneuver_resolver.ts`.
   - *Finding:* `isActorUnderSpatialSuppression` already suppresses `su`/`sp` abilities inside antimagic/dead-magic fields (`alternate_magic_helpers.ts:62`). When we add `grantedNaturalWeapons` (Amon's Ram Attack, Ex/Su? Per ToM p. 22, Amon's Ram Attack is **Ex** while Darkvision/Fire Breath are **Su**, and **only active when Amon's physical sign is not suppressed** — `pact_magic_dag.ts` already tracks `suppressedSign`!), we should honor `requiresUnsuppressedSign?: boolean` cleanly!
2. **Energy Resistance Stacking Semantics in `resolveEffectiveEnergyResistance`:**
   - *Checked:* D&D 3.5e SRD (DMG p. 293): multiple sources of energy resistance do **NOT** stack (only the highest value applies).
   - *Implication:* For `flame_s_blessing.json`, instead of emitting base `5` + `+5` at Tumble 5+ (which would wrongly require summing!), ToB p. 53 defines **tiers** (`4+ → 5`, `9+ → 10`, `14+ → 20`, `19+ → Fire Immunity`), where each tier emits its full resistance value (`5`, `10`, `20`) and `Math.max` naturally selects the highest unlocked tier — 100% SRD-compliant!
3. **`self:balancing` Emission on Slippery/Narrow Tiles (`balance.json`):**
   - *Checked:* Grep confirmed `dnd35e_dag_adapter.ts:1465` checks `mergedSelfTags.includes('self:balancing')`, yet zero code emits `'self:balancing'` on grease/ice/narrow-ledge tiles.
   - *Recommendation:* While fixing `balance.json`'s dead `ruleOverride`, also check `semantic_tags_context.ts` to emit `'self:balancing'` when an actor stands on a floor hazard requiring a Balance check, so the 5+ ranks Balance flat-footed immunity actually triggers in live play!
4. **Save/Sleep & Backward Compatibility for New Optional Fields:**
   - *Checked:* All proposed schema additions (`partialSaveDurationRounds`, `grantedNaturalWeapons` on vestiges, `rendProfile` on soulmeld chakra binds, `extraMeleeDamageDice` / strike profile fields on maneuvers, `minSkillRanks` / `targetLargerThanSelf` on `ModifierConditionSchema`) are strictly optional with safe defaults — zero breaking changes to existing saves, cold-stored chunks, or existing JSON files.
5. **Tome of Magic `sourceOrigin` Normalization:**
   - *Checked:* `maneuvers/` (Tome of Battle) and `soulmelds/` (Magic of Incarnum) use `"sourceOrigin": "non_srd"`. Meanwhile `vestiges/`, `shadow_mysteries/`, and `truename_utterances/` (all WotC *Tome of Magic*) currently use `"sourceOrigin": "third_party"`. Aligning them to `"non_srd"` makes source filtering consistent across WotC 3.5e supplements.

---

## 8. Gate 1 — Clarifying Decisions Requested Before Phase 2 Planning

Please confirm your preferences on these 4 decisions so I can draft `./docs/implementation_plan.md`:

1. **Q1 — Full RAW & Hidden Runtime Bug Sweep:** Should M245 fix **all** uncovered hidden runtime/RAW bugs in addition to the 14 automated scanner findings (notably: `resolveEffectiveEnergyResistance` DAG bug for `flame_s_blessing`/Pact, `punishing_stance` +1d6, `adapt_body` removing the broken half-magic-damage bug, `psychic_crush` +4 save bonus, `inflict_pain` 1-round partial save, `knowledge_religion` +2 Turn Undead synergy, `search.json` non-RAW synergy removal, `amon` Ram Attack, `naberius` Faster Ability Healing + Silver Tongue, `girallon_arms` Rend + `incarnate_avatar` / `unicorn_horn` chakra binds)? *(Recommended: **Yes** — these are genuine broken mechanics in live play.)*
2. **Q2 — Declarative Primitives for All 7 Defective Martial Maneuvers:** Should we add clean, reusable declarative schema primitives in `maneuver_system.types.ts` + `maneuver_resolver.ts` to wire all 4 empty strikes (`leading_the_attack`, `vanguard_strike`, `stone_bones`, `mighty_throw`) and all 3 non-RAW maneuvers (`sapphire_nightmare_blade` pre-attack Concentration check, `wolf_fang_strike` two-weapon `-2` strike, `stonefoot_stance` Str-check bonus + relative larger-foe condition)? *(Recommended: **Yes**.)*
3. **Q3 — White Raven Stance Handoff from M244:** Should we also add 1 Level 1 White Raven stance (`leading_the_charge.json`, ToB p. 91) in M245 so M244's `white_raven_defense` and `song_of_the_white_raven` feats can be exercised end-to-end in live play, or stick strictly to the existing 129 files?
4. **Q4 — Tome of Magic (`shadow_mysteries`, `truename_utterances`, `vestiges`) RAW & `sourceOrigin` Alignment:** Should we bring `fortify_armour` (25%/50% fortification instead of `+2 AC`), `arrow_of_dusk` / `life_fades` (nonlethal + fatigued), `fog_from_the_void` (real spatial fog field via `alternate_magic_helpers.ts`), and `word_of_nurturing_minor` (Fast Healing 3 for 3 rounds) to ToM RAW, and align Tome of Magic `sourceOrigin` from `"third_party"` to `"non_srd"`? *(Recommended: **Yes**.)*
