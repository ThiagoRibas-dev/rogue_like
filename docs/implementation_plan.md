# Milestone 250 — Implementation Plan (`docs/implementation_plan.md`)

**Milestone:** M250 — Items, Item Enhancements & Crafting Rules (`docs/MILESTONES.md:3186–3191`)  
**Phase:** Phase 2 — Implementation Plan Pass (Awaiting Explicit User Approval)  
**Confirmed Research:** `docs/research_notes.md` (Gate 1 confirmed with Q1–Q4 decisions)

---

## 1. Confirmed Scope Decisions (from Gate 1)

- **Q1 (Core M250 Fixes):** Approved in full (`bottle_of_air`, `belt_of_dwarvenkind`, `lens_of_detection`, `expandable_pole`, `everburning_torch`/`candle`/`common_lamp`, `belt_of_giant_strength_plus{2,4,6}`, `darkwood_heavy_shield`, `resolveEffectiveArmorStats` SPOC + 5 inherited armors, `activateEquippedItemAbility` SLA dispatch, `item_enhancements.json` `bane`/`holy`/`unholy`/`brilliant_energy`, `crafting_rules.json` `"back"` slot affinity, auditor blindspot fixes).
- **Q2 (`crystal_of_return_*` & `ammo:*`):** Approved using reusable Console/Cartridge primitives, strictly avoiding actor-state Quick Draw clobbering when equipping/unequipping a crystal-socketed weapon.
- **Q3 (`thieves_tools` & `potion_belt`):** Enforce PHB `-2` improvised penalty when lacking `thieves_tools` on `open_lock`/`disable_device`; move `potion_belt.json` from `"leg"` to `"waist"` (aligning with FRCS p. 96 and all other belts).
- **Q4 (Full Functionality on Touched Items):** Implement full, reusable declarative functionality for **alchemical splash/thrown weapons** (`acid_flask`, `alchemists_fire`, `holy_water`, `thunderstone`, `tanglefoot_bag`, `smokestick`, `oil_flask`, `flour_pouch`), **spell-storing triggered seals** (`glyph_seal`, `glyph_seal_greater`), and **psychoreactive matter-shaping** (`shapesand`).

---

## 2. Phase 2 Checklist

### 2.1 Re-Evaluated Generalizations Against Concrete Design (Reuse Contracts & Non-Goals)

| Primitive / Extension | Tier | Concrete Reuse Contract | Explicit Non-Goals | Still the Right Call? |
| --- | --- | --- | --- | --- |
| **`resolveEffectiveArmorStats(itemDef, itemComp)`** (`src/rulesets/dnd35e/equipment/special_materials.ts`) | Tier 2 | Single SPOC computing `{ effectiveCategory, armorBonus, enhancementBonus, maxDexBonus, armorCheckPenalty, arcaneSpellFailure, adamantineDrAmount }` from raw base `armorStats` + `specialMaterial` + `isMasterwork`/`permanentBonus`. Consumed by `dnd35e_equipped_item_dag.ts`, `semantic_tags_context.ts`, and `spell_cast_helpers.ts`. | Does NOT mutate `ItemDefinition` or re-compute item GP value/weight. | **Yes** — eliminates 3 fragmented call sites and fixes both Mithral ASF and 5 double-counted armors at once. |
| **Passive / Default-Lit & Enhancement-Emitted Light** (`src/systems/light_emitter.system.ts`) | Tier 1 | `getActiveLightEmitters` evaluates both explicit `LightEmitterComponent` AND implicit `defaultLit` items (`def.lightSource.defaultLit === true`, `permanent_light` + `light_radius_ft:<N>`, or attached enhancement `grantedTags` carrying `light_radius_ft:<N>` + `permanent_light` via `RulesetContract` / item enhancement metadata). `buildLightEmitterFromItem` also follows `baseItemId` inheritance when `lightSource` is absent. | Does NOT scan arbitrary ground props without `LightEmitter` or `lightSource.defaultLit`; zero D&D imports in Tier 1. | **Yes** — makes *Everburning Torch* and *Brilliant Energy* weapons illuminate automatically upon equip/carry. |
| **Declarative Thrown Impact Profile + `RulesetContract.onProjectileImpact`** (`src/types/campaign/item.ts`, `src/systems/projectile.system.ts`, `src/rulesets/dnd35e/combat/splash_weapon_resolver.ts`) | Tier 1 + Tier 2 | Tier 1 `ItemDefinitionSchema.throwable` declares pure data (`damageDice`, `damageType`, `splashRadiusFt`, `splashDamage`, `targetTagsAny`, `secondaryBurn`, `areaStatusEffect`, `deployFieldOnImpact`). `projectile.system.ts` resolves 3D trajectory, collision, scatter, and `destroyOnImpact` destruction, then invokes `ruleset.onProjectileImpact?.(...)` for ruleset dice/saves/splash/fields/acoustics (falling back to flat `throwable.damage` when no ruleset hook is present). | Does NOT rewrite ranged bow/thrown weapon attack routines (`dnd35e_ranged_adapter.ts`). | **Yes** — powers all 8 alchemical/utility flasks declaratively with zero item-ID switches. |
| **Spell-Triggered Trap Primitive (`TrapComponent.storedSpellPayload` + `RulesetContract.onSpellTrapTriggered`)** (`src/types/components/world_components.types.ts`, `src/systems/trigger/systemic.ts`, `src/rulesets/dnd35e/equipment/item_utility_resolvers.ts`) | Tier 1 + Tier 2 | Reuses existing `ItemOverlayStoredSpellPayload` on `TrapComponent` so any item with `spellStorageProfile` (`glyph_seal`, `glyph_seal_greater`, future *Glyph of Warding* / *Symbol* / *Explosive Runes*) can store a spell via `ItemOverlayEntry.storedSpellPayload` and affix it as a triggered `TrapComponent` that executes `castDnD35eSpell` on intruder entry. | Does NOT build a bespoke container-locking UI modal; supports both world tile and object/container entity targets cleanly via `affixGlyphSeal`. | **Yes** — directly reuses `ItemOverlayStoredSpellPayload` + `TrapComponent` + `processTraps`! |
| **Non-Destructive Matter-Shaping Overlay (`ItemDefinitionSchema.matterShaping` + `ItemComponent.shapedAsItemId`)** (`src/types/campaign/item.ts`, `src/types/components/item_components.types.ts`, `src/rulesets/dnd35e/equipment/item_inheritance.ts`, `src/rulesets/dnd35e/equipment/item_utility_resolvers.ts`) | Tier 1 + Tier 2 | Any item declaring `matterShaping: { checkAbility, checkDc, maxWeightLbs, forbidMagical }` can be reshaped via `shapeMatterItem(...)` (ability check vs DC) by setting `ItemComponent.shapedAsItemId`. `resolveEffectiveItemDefinition` projects the target mundane item's `tags`, `weaponStats`, `armorStats`, `equippable`, `crossingRecipe`, `lightSource`, `probeReachFt` while preserving `itemId: "shapesand"` and reversibility (`revertShapedMatterItem`). | Does NOT create/destroy entities or allow duplicating magical/charged consumables. | **Yes** — cleanly reusable for *Shapesand*, *Marvelous Pigments*, or *Rod of Lordly Might* modes. |
| **Host-Item Scoped Quick Draw, Call Weapon, Returning & Ammo Matching** (`action_budget_hydration.ts`, `weapon_profile_parser.ts`, `dnd35e_ranged_adapter.ts`, `item_utility_resolvers.ts`) | Tier 2 | Reuses `DND35E_RULE_KEY.DrawWeaponFreeAction` (Horizon 2 feat stays untouched!) + per-item socket/overlay `grantsFreeDraw` check inside `resolveDrawWeaponActionCost`; `isReturning` projected in `weapon_profile_parser.ts` and honored in `dnd35e_ranged_adapter.ts`; `recallBoundWeaponToHand` consumes `callRangeFt` (`30 ft` Move action); `isAmmoCompatibleWithWeapon` consumes `weaponStats.ammunitionType` vs `ammo:<type>` tags. | Does NOT project host-item `grantsFreeDraw` into actor-wide `ruleOverrides` (prevents leaking Quick Draw onto un-socketed weapons OR clobbering the *Quick Draw* feat). | **Yes** — directly satisfies Q2's anti-clobbering invariant! |
| **Item-Activated SLA Dispatch** (`src/rulesets/dnd35e/equipment/item_activation.ts`) | Tier 2 | `activateEquippedItemAbility` dispatches `ability.spellLikeSpellId` through `castDnD35eSpell` (`asSpellLike: true`, `casterLevelOverride: ability.spellLikeCasterLevel`, default target = actor position or optional `targetPos`). | Does NOT duplicate spell resolution logic; strictly delegates to `castDnD35eSpell`. | **Yes** — 15 lines of code activates 4 SRD items and all future command-word SLAs. |

---

### 2.2 SPOC & Reuse Table (with Step 1 SPOC Scheduling & Old-Brain Eviction)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| Armor/Shield effective stats (Max Dex, ACP, ASF, category, Adamantine DR) | **Create** `resolveEffectiveArmorStats` in `src/rulesets/dnd35e/equipment/special_materials.ts` *(Step 1)* | `dnd35e_equipped_item_dag.ts:194–271`, `semantic_tags_context.ts:123–143`, `spell_cast_helpers.ts:922–955` | Evicts duplicated inline Mithral/Adamantine/Masterwork math in 3 files and fixes missing `-10%` Mithral ASF & 5 double-counted armors. |
| Weapon draw action cost (`'free'` vs `'move'`) | **Extend** `resolveDrawWeaponActionCost` in `src/rulesets/dnd35e/cartridge/action_budget_hydration.ts:233` *(Step 1)* | `dnd35e_turn_budget.ts:356` (`IntentType.EquipItem`) | Prevents separate crystal-vs-feat Quick Draw paths and guarantees *Quick Draw* feat is never clobbered on equip/unequip. |
| Returning weapon & ammo-type compatibility | **Extend** `weapon_profile_parser.ts` (`isReturning`, `ammunitionType`) + `dnd35e_ranged_adapter.ts:545` *(Step 1)* | `resolveDnD35eRangedAttack` | Eliminates dead `crystal:returning` & `ammo:*` tags; callers no longer must hand-pass `returning: true`. |
| Thrown alchemical/splash impact effects | **Create** `resolveDnD35eProjectileImpact` in `src/rulesets/dnd35e/combat/splash_weapon_resolver.ts`, invoked via `RulesetContract.onProjectileImpact` from `src/systems/projectile.system.ts` *(Step 1)* | `processProjectileThrow` (`apply.system.ts:317` → `projectile.system.ts`) | Evicts flat-only damage fallback for alchemical flasks; reuses existing `applyStatusEffect`, `resolveSavingThrow`, `emitAcousticPulse`, `deployTacticalFloorHazardItem`, `DUSTED_STATUS_ID`. |
| Stored spell trigger traps, weapon recall & matter shaping | **Create** `src/rulesets/dnd35e/equipment/item_utility_resolvers.ts` (`storeSpellInGlyphSeal`, `affixGlyphSeal`, `triggerStoredSpellTrap`, `recallBoundWeaponToHand`, `shapeMatterItem`, `revertShapedMatterItem`) *(Step 1)* | `dnd35e_ruleset.ts` (`onSpellTrapTriggered`), `item_inheritance.ts` (`shapedAsItemId` projection), `dungeon_skill_verbs.ts` | Reuses `ItemOverlayStoredSpellPayload`, `TrapComponent`, `processTraps`, `castDnD35eSpell`, `measureDnD35Distance3DFt`. |
| Item-activated SLAs | **Extend** `activateEquippedItemAbility` in `src/rulesets/dnd35e/equipment/item_activation.ts` *(Step 1)* | All equipped/carried item `activatedAbilities` with `spellLikeSpellId` | Evicts silent no-op on `hand_of_the_mage`, `hat_of_disguise`, `helm_of_comprehend_languages_and_read_magic`, `ring_of_blinking`. |
| Carried tool-tag lookup (`thieves_tools`, `reach_probe`) | **Extend** `src/rulesets/dnd35e/skills/dungeon_skill_verbs.ts` (`hasActorCarriedToolWithTag` + `probeReachFt`) *(Step 2)* | `case 'unlock'`, `case 'disarm'`, `case 'probe'` | Ensures `masterwork_thieves_tools` (inherited), `expandable_pole`, AND `shapesand` shaped as `thieves_tools`/`pole_10ft` all work through one lookup! |
| Dynamic light emission (`defaultLit`, `permanent_light`, enhancement light) | **Extend** `src/systems/light_emitter.system.ts` (`buildLightEmitterFromItem`, `getActiveLightEmitters`) *(Step 1)* | `evaluateDynamicLightAtTile`, `cover_senses.ts` | Evicts requirement to manually attach `LightEmitterComponent` to *Everburning Torch* or *Brilliant Energy* weapons. |
| Contextual tracking skill tag | **Extend** `src/rulesets/dnd35e/skills/living_world_field_skills.ts:193` *(Step 2)* | `resolveFieldSurvivalAction` (`mode === 'track'`) | Wires canonical `'skill_context:tracking'` (matching `skill_context:stonework`, `skill_context:running_jump`, `skill_context:demoralize`). |
| Declarative `bane` enhancement | **Extend** `DnD35ItemEnhancementSchema` + `dnd35e_equipped_item_dag.ts:296` + `weapon_profile_parser.ts:279` *(Step 2)* | `item_enhancements.json/bane` | Evicts hardcoded `BANE_ENHANCEMENT_BONUS_DELTA = 2` and `'2d6'` literals from `.ts`. |

---

### 2.3 Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| Alchemical splash damage, secondary burn, deafen, tanglefoot, smoke, flour reveal | `if (itemId === 'alchemists_fire') ... else if (itemId === 'thunderstone') ...` | Extended `ItemDefinitionSchema.throwable` (`damageDice`, `damageType`, `splashRadiusFt`, `splashDamage`, `targetTagsAny`, `secondaryBurn`, `areaStatusEffect`, `deployFieldOnImpact`) | **Yes** — new alchemical bombs/flasks require JSON only. |
| Glyph Seal spell storage & triggered discharge | `if (itemId.startsWith('glyph_seal'))` checking tag `max_spell_level:2` | `DnD35ItemDefinitionSchema.spellStorageProfile: { maxSpellLevel, triggerKind: 'glyph_ward' }` + `ItemOverlayStoredSpellPayload` + `TrapComponent.storedSpellPayload` | **Yes** — new seals/runes require JSON only. |
| Shapesand reshaping into mundane items | `if (itemId === 'shapesand')` parsing `wis_dc:16` | `ItemDefinitionSchema.matterShaping: { checkAbility, checkDc, maxWeightLbs, forbidMagical }` + `ItemComponent.shapedAsItemId` | **Yes** — new morphing putty/pigments require JSON only. |
| Crystal of Return (Quick Draw, 30-ft Call, Returning) | `if (crystalId === 'crystal_of_return_greater')` | `DnD35SocketDescriptorSchema` fields (`grantsFreeDraw`, `callRangeFt`, `grantsReturning`) + existing `crystal:*` tags preserved for benchmark compatibility | **Yes** — new weapon crystals require JSON only. |
| Expandable Pole 11-ft probe reach | Parsing dead `probe_reach:11ft` string | `ItemDefinitionSchema.probeReachFt` + canonical `reach_probe` tag | **Yes** — new telescoping poles require JSON only. |
| Bane `+2` / `+2d6` bonus | Hardcoded `BANE_ENHANCEMENT_BONUS_DELTA = 2` / `'2d6'` | `DnD35ItemEnhancementSchema` fields (`conditionalEnhancementBonusDelta`, `conditionalExtraDamageDice`, `requiresDesignatedCreatureType`) | **Yes** — *Greater Bane* (`+3`/`+3d6`) requires JSON only. |
| Holy / Unholy opposite-alignment negative level | Hardcoded alignment check in combat | Declarative `effectBundle.modifiers` `{ target: "negative_levels", value: 1, type: "untyped", condition: { selfTagsAny: ["alignment:evil"] } }` (mirroring `axiomatic`) | **Yes** — *Anarchic* or custom aligned weapons require JSON only. |
| Brilliant Energy 20-ft light | Dead `light_source:20ft` tag | Canonical `light_radius_ft:20` + `permanent_light` tags on `effectBundle.grantedTags` (consumed by `light_emitter.system.ts`) | **Yes** — any glowing weapon enhancement requires JSON only. |
| Zero hot-loop Zod `.parse()` | Running `ItemDefinitionSchema.parse()` inside DAG/render/throw loops | All schemas validated strictly at load/validator boundaries (`scripts/run-validator.ts` & loader); runtime reads typed properties directly. | **Yes** — zero hot-loop parsing overhead. |

---

### 2.4 Cascading Effects & Dependency Check

- **Downward dependency direction (`lint:arch`):**
  - Tier 1 (`src/types/` → `src/systems/light_emitter.system.ts`, `src/systems/projectile.system.ts`, `src/systems/trigger/systemic.ts`) NEVER imports `src/rulesets/dnd35e/*`; delegates via `RulesetContract` optional hooks (`onProjectileImpact`, `onSpellTrapTriggered`, `resolveItemEnhancementLightRadiusFt` or generic enhancement tag lookup via `state.campaign.systemContent`).
  - Tier 2 (`equipment/item_activation.ts` → `magic/spell_cast_resolver.ts`; `equipment/item_utility_resolvers.ts` → `magic/spell_cast_resolver.ts` & `equipment/item_inheritance.ts`; `combat/splash_weapon_resolver.ts` → `combat/floor_hazard_item_utils.ts`, `spatial/stealth_resolver.ts`, `systems/sound.system.ts`): strictly acyclic! (Verified `spell_cast_resolver.ts` does NOT import `item_activation.ts` or `item_utility_resolvers.ts`.)
- **Save-schema compatibility:** All new fields on `ItemComponent` (`shapedAsItemId?: string`) and `TrapComponent` (`storedSpellPayload?: ItemOverlayStoredSpellPayload`) are optional plain-JSON primitives — 100% backward-compatible with existing saves (zero save migration break!).
- **SSOT sync:** Adding 2 new Tier 2 files (`src/rulesets/dnd35e/combat/splash_weapon_resolver.ts` and `src/rulesets/dnd35e/equipment/item_utility_resolvers.ts`) requires registering them in `docs/ssot/ssot_dnd35e.json` and regenerating `docs/SSOT_DND35E.md` via `bun scripts/map-codebase.ts` in Phase 4!
- **Existing tests verified against cascades:**
  - `tests/dnd35e/combat/equipment_and_strike_modifiers.test.ts:231` (manually constructs `slots` with `belt_of_giant_strength_plus4`): unaffected (and we can keep it passing cleanly).
  - `tests/dnd35e/m222c2_authorable_items.test.ts`: DR on `adamantine_breastplate`/`dwarven_plate`, aura on `breastplate_of_command`, `belt_of_dwarvenkind` language/CON — all stay green AND gain exact RAW ACP/MaxDex/ASF!
  - `tests/dnd35e/combat/items_sockets_crafting.test.ts` & `l20_triel_remi_myn_benchmark.test.tsx`: `crystal:quick_draw` & `crystal:call_30ft` tags preserved!
  - `tests/dnd35e/character_builder/skills_matrix.test.ts:276` & `tests/dnd35e/combat/incursion_tactical_enhancements.test.ts:66`: both use `25` skill ranks vs DC `20`, so `-2` improvised tool penalty when lacking `thieves_tools` still passes cleanly!
  - `tests/scripts/audit_content_parity.test.ts`: update positive calibration to assert `m250Issues === []` and update negative calibration lines 79–87 (which previously pinned `arrows_20` and `thieves_tools`) to assert remaining genuine M238/M251 findings!
- **`default` campaign showcase:** Verify `scripts/run-validator.ts` passes with 0 errors across all 5 campaigns (no shadow drift introduced).

---

### 2.5 Authentic Live-Pipeline Test Strategy (`tests/dnd35e/m250_items_enhancements_crafting_parity.test.ts`)

Every test runs through authentic creation, equipment, and live system/cartridge pipelines (`applyCharacterCreationToPlayer`, `processEquipItemIntent`, `applyIntentWithCost`, `processApplyIntent`, `activateEquippedItemAbility`, `resolveDnD35eRangedAttack`, `castDnD35eSpell`, `processTraps`, `evaluateDynamicLightAtTile`, `collectEquippedArcaneSpellFailure`, `computeCustomItemCost`, `resolveFieldSurvivalAction`) — ZERO synthetic `DnD35EntityData` shortcut blobs:

1. **Task 250.1 — Breathing, Poison, Tracking, Stonecunning & Slots:**
   - Equip `bottle_of_air` → blocks inhaled poison (`effect:poison+vector:inhaled`), `gas`, `suffocation`, `drowning` (matching `necklace_of_adaptation`), while contact/injury poison still applies.
   - Verify `antitoxin` (+5 alchemical Fort vs poison) & `periapt_of_proof_against_poison` (full poison immunity).
   - Equip `belt_of_dwarvenkind` on a human → `+2` Search with `skill_context:stonework`, `+4` Diplomacy vs dwarf, `+2` vs gnome/halfling, `-2` vs elf (and `0` on blank untargeted sheet!).
   - Equip `lens_of_detection` → `resolveFieldSurvivalAction(..., 'track')` automatically applies `+5` Survival bonus via `'skill_context:tracking'`.
   - Equip `belt_of_giant_strength_plus4` and `potion_belt` via `processEquipItemIntent` → both equip cleanly into `waist_1` (not `torso`/`leg`!).
2. **Task 250.1 — Lights, Activated SLAs, Thieves' Tools & Expandable Pole:**
   - Carry `everburning_torch` (without manually adding `LightEmitterComponent`) → `evaluateDynamicLightAtTile` returns `'bright'` at 20 ft, `'shadowy'` at 40 ft! Same for an equipped `brilliant_energy` longsword (20 ft bright / 40 ft shadowy)!
   - Equip `ring_of_blinking` / `hat_of_disguise` / `helm_of_comprehend_languages_and_read_magic` → `activateEquippedItemAbility` actually casts `blink` / `disguise_self` / `comprehend_languages` as an SLA at the item's CL and applies the spell's live status effect!
   - Attempt `unlock` / `disarm` via `processApplyIntent` without `thieves_tools` vs carrying `thieves_tools` vs `masterwork_thieves_tools` → verifies exact `-2` improvised penalty vs `0` vs `+2` circumstance bonus!
   - Probe with `expandable_pole` → recognized as `reach_probe` with 11-ft probe reach!
3. **Task 250.1/Q2 — Crystal of Return (Anti-Clobbering Quick Draw, 30-ft Call, Returning) & Ammo Compatibility:**
   - **Anti-Clobbering Quick Draw test:**
     - Fighter *without* Quick Draw feat sockets `crystal_of_return_least` onto a masterwork longsword → equipping that longsword costs `'free'` (0 Move actions spent), while equipping an un-socketed dagger still costs `'move'`!
     - Fighter *with* Quick Draw feat equips and unequips the crystal-socketed longsword → Fighter STILL draws any weapon as a `'free'` action (feat NEVER clobbered!).
   - **30-ft Call (`crystal_of_return_lesser`):** Drop the socketed weapon 25 ft away → `recallBoundWeaponToHand` spends a Move action and teleports it into hand; fails cleanly if > 30 ft away!
   - **Returning (`crystal_of_return_greater`):** Throw the socketed weapon via `resolveDnD35eRangedAttack` (without passing `returning: true`) → `weaponReturned === true` automatically!
   - **Ammo matching (`ammo:*`):** Firing `longbow` with `arrows_20` succeeds; firing `longbow` with `crossbow_bolts_10` or `sling_bullets_10` aborts cleanly with an incompatible-ammunition reason!
4. **Task 250.1/Q4 — Alchemical Splash Weapons, Glyph Seals & Shapesand:**
   - **Splash weapons (`processApplyIntent` `'throw'`):**
     - `acid_flask` deals `1d6` acid to direct hit + `1` acid splash to adjacent 5-ft enemy and destroys flask on impact.
     - `alchemists_fire` deals `1d6` fire + `1` fire splash + applies secondary burning status (`1d6` next round).
     - `holy_water` damages an undead target (`2d4` positive + `1` splash to adjacent undead) and deals `0` damage to a neutral human!
     - `thunderstone` triggers Fort DC 15 deafened save in 10-ft radius + emits 80 dB acoustic event!
     - `tanglefoot_bag` applies `entangled` + Ref DC 15 glued (`immobilized`).
     - `smokestick` spawns `smoke` field at impact tile; `flour_pouch` applies `dusted` to invisible target in 5-ft radius!
   - **Glyph Seal & Greater Glyph Seal:**
     - Wizard stores a 2nd-level spell (e.g., `scorching_ray` / `glitterdust`) into `glyph_seal` (rejects 3rd-level spell `fireball` cleanly!), affixes it to a tile/container, and when a hostile goblin steps onto it (`processTraps`), the stored spell triggers on the goblin and discharges!
     - `glyph_seal_greater` accepts up to 5th-level spells (e.g., `fireball`), rejects 6th-level!
   - **Shapesand:**
     - Succeeding DC 16 Wisdom check shapes `shapesand` into `thieves_tools` (weight 1 lb <= 12 lb) → actor now has no `-2` penalty on `open_lock`!
     - Rejects magical items (e.g., `longsword_plus1`) and items > 12 lb (e.g., `full_plate` 50 lb)!
     - Failing DC 16 Wisdom check leaves `shapesand` unshaped; `revertShapedMatterItem` cleanly restores raw `shapesand`!
5. **Task 250.2 — Armor Special Material De-Duplication, Mithral ASF, Enhancements & Crafting:**
   - Equip `elven_chain` (Max Dex `+4`, ACP `-2`, ASF `20%`, `armor:light`, 30 ft speed), `mithral_shirt` (Max Dex `+6`, ACP `0`, ASF `10%`), `mithral_chain_shirt` (Max Dex `+6`, ACP `0`, ASF `10%`), `adamantine_breastplate` (ACP `-3`, DR `2/-`), `dwarven_plate` (ACP `-5`, DR `3/-`), `breastplate_of_command` (AC `+7`, ACP `-3`) — ZERO double-counting!
   - Equip `holy` longsword on an Evil actor → suffers `1` negative level (`-1` attack/saves, `-5` max HP); Good actor suffers `0`! Mirror for `unholy` on Good vs Evil actor!
   - Equip `bane` (undead) longsword → reads `+2` / `2d6` from `item_enhancements.json/bane` cleanly.
   - `computeCustomItemCost` crafting Cloak of Resistance (`slot: 'back'`) and Cloak of Charisma (`slot: 'back'`) → `isAffinitySlot === true` (NO 1.5× surcharge!).

---

### 2.6 Task-Specific Planning Considerations *(Self-Extending)*

1. **`belt_of_dwarvenkind` `-2` CHA penalty when `targetTags` is empty vs. populated:**
   - Verified in `stacking_engine.ts`: when `targetTags` is `undefined`/`[]`, `targetTagsNone` evaluates to `true`, while `targetTagsAny` evaluates to `false`.
   - **Resolution:** Put BOTH `targetTagsAny` (all creature types: `["type:humanoid", "type:monstrous_humanoid", "type:giant", "type:fey", "type:outsider", "type:dragon", "type:aberration", "type:magical_beast", "type:animal", "type:undead", "type:construct", "type:elemental", "type:plant", "type:ooze", "type:vermin"]`) AND `targetTagsNone: ["subtype:dwarf", "race:dwarf", "subtype:gnome", "race:gnome", "subtype:halfling", "race:halfling"]` on the `-2` competence modifier! On an untargeted character sheet (`targetTags` empty), the penalty is inactive (`0`); against any actual non-dwarf/gnome/halfling creature (e.g., Elf, Orc, Human), it applies `-2` accurately!
2. **`elven_chain` / `mithral_shirt` / `adamantine_breastplate` / `dwarven_plate` / `breastplate_of_command` `baseValue` & `weight` preservation:**
   - Removing only `armorStats` from those 5 JSON files keeps their explicit `weight`, `baseValue`, `tags`, `equippable`, `specialMaterial`, `magicalProperties`, and `effectBundle` intact! `resolveEffectiveItemDefinition` inherits ONLY `armorStats` from `baseItemId` (`chainmail`, `chain_shirt`, `breastplate`, `full_plate`), and `resolveEffectiveArmorStats` applies Mithral/Adamantine/Masterwork deltas **once**!
3. **`projectile.system.ts` `destroyOnImpact` cleanup ordering:**
   - Currently `projectile.system.ts:236–250` moves a thrown item onto the map (`addComponent(..., Position)`) even when `itemDef.throwable?.destroyOnImpact === true`!
   - **Resolution:** Pass `itemComp` & `itemDef` to `ruleset.onProjectileImpact(...)` BEFORE removing the destroyed flask entity (so the hook can read `itemComp`/`itemDef`/tags/coating), and if `itemDef.throwable?.destroyOnImpact === true`, remove the item entity from inventory AND `removeEntity(nextState, intent.toolEntityId)` cleanly after impact (instead of leaving broken flask entities on the floor!). Non-destroyed thrown items (e.g., `caltrops` with `destroyOnImpact: false`, or daggers) keep exact existing drop-on-floor + gravity behavior!
4. **Preventing double-damage on thrown flasks (`projectile.system.ts` vs `onProjectileImpact`):**
   - If `ruleset.onProjectileImpact` is defined AND returns `{ handled: true, state }`, `projectile.system.ts` skips its generic flat `baseDamage` block (so `acid_flask` doesn't take BOTH generic flat `4` damage AND `1d6` acid damage!). Non-alchemical thrown objects (e.g., throwing a brick or dagger where `throwable` has no `damageDice`/`splashRadiusFt`/`areaStatusEffect`/`deployFieldOnImpact`) return `{ handled: false, state }` and continue through the existing generic flat-damage path!
5. **Shapesand + `resolveEffectiveItemDefinition` recursion & weight guard:**
   - If `itemComp.shapedAsItemId` is set (and `!== rawItemDef.id` and `!visited.has(itemComp.shapedAsItemId)`), `resolveEffectiveItemDefinition` resolves the target mundane item definition (`shapedDef`) and overlays `tags`, `weaponStats`, `armorStats`, `equippable`, `crossingRecipe`, `lightSource`, `probeReachFt` onto the Shapesand item while keeping `id: rawItemDef.id`, `matterShaping: rawItemDef.matterShaping`, and `name: "${rawItemDef.name} (${shapedDef.name})"`. That guarantees `hasActorCarriedToolWithTag`, `weapon_profile_parser`, `dungeon_skill_verbs`, and `light_emitter` ALL recognize shaped Shapesand automatically without breaking `itemId` provenance!

---

## 3. Concrete Implementation Steps & Key Code Snippets

### Step 1 — Core Tier 1 & Tier 2 Primitives & SPOCs
1. **`src/types/campaign/item.ts` & `src/types/components/item_components.types.ts` & `src/types/components/world_components.types.ts` & `src/types/ruleset.types.ts`:**
   - Extend `ItemDefinitionSchema.throwable` with optional declarative splash/burn/area-status/deploy fields; add `ItemDefinitionSchema.matterShaping` & `ItemDefinitionSchema.probeReachFt`.
   - Add `readonly shapedAsItemId?: string | undefined` to `ItemComponent`.
   - Add `readonly storedSpellPayload?: ItemOverlayStoredSpellPayload | undefined` to `TrapComponent`.
   - Add optional hooks `onProjectileImpact?` and `onSpellTrapTriggered?` to `RulesetContract`.
2. **`src/rulesets/dnd35e/types/system/item_system.types.ts`:**
   - Extend `DnD35ItemEnhancementSchema` with `conditionalEnhancementBonusDelta?: number`, `conditionalExtraDamageDice?: string`, `requiresDesignatedCreatureType?: boolean`.
   - Extend `DnD35SocketDescriptorSchema` with `grantsFreeDraw?: boolean`, `callRangeFt?: number`, `grantsReturning?: boolean`.
   - Add `DnD35SpellStorageProfileSchema` (`maxSpellLevel`, `triggerKind: z.enum(['glyph_ward'])`) to `DnD35ItemDefinitionSchema.spellStorageProfile`.
3. **`src/rulesets/dnd35e/equipment/special_materials.ts`:**
   - Add `resolveEffectiveArmorStats(itemDef, itemComp)` SPOC:
   ```ts
   export interface EffectiveArmorStats {
     readonly armorCategory: 'light' | 'medium' | 'heavy' | 'shield' | 'tower_shield';
     readonly effectiveCategory: 'light' | 'medium' | 'heavy' | 'shield' | 'tower_shield';
     readonly armorBonus: number;
     readonly maxDexBonus: number | null;
     readonly armorCheckPenalty: number;
     readonly arcaneSpellFailure: number;
     readonly adamantineDrAmount: number;
     readonly isMetal: boolean;
   }
   ```
   - Route `dnd35e_equipped_item_dag.ts:194–271`, `semantic_tags_context.ts:123–143`, and `spell_cast_helpers.ts:922–955` through `resolveEffectiveArmorStats`.
4. **`src/rulesets/dnd35e/equipment/item_inheritance.ts`:**
   - Project `itemComp.shapedAsItemId` cleanly inside `resolveEffectiveItemDefinition`.
5. **`src/systems/light_emitter.system.ts`:**
   - Follow `baseItemId` in `buildLightEmitterFromItem`; in `getActiveLightEmitters`, also derive implicit lit emitters for equipped/carried items with `lightSource.defaultLit === true` or `permanent_light` + `light_radius_ft:<N>` (including equipped weapon/armor enhancement `grantedTags` carrying `light_radius_ft:<N>` + `permanent_light`).
6. **`src/systems/projectile.system.ts` & `src/rulesets/dnd35e/combat/splash_weapon_resolver.ts`:**
   - Delegate declarative thrown impact profiles via `ruleset.onProjectileImpact`; properly destroy `destroyOnImpact: true` items after impact.
   - Implement `resolveDnD35eProjectileImpact` in `splash_weapon_resolver.ts` handling direct dice + damage type + target filter (`holy_water`), 5-ft splash damage (`acid_flask`, `alchemists_fire`, `holy_water`), secondary burn (`alchemists_fire`), area status + save + acoustic pulse (`thunderstone`, `tanglefoot_bag`, `flour_pouch`), and field deployment (`smokestick`, `oil_flask`).
7. **`src/systems/trigger/systemic.ts` & `src/rulesets/dnd35e/equipment/item_utility_resolvers.ts`:**
   - In `processTraps`, when `trap.storedSpellPayload !== undefined`, invoke `getActiveRuleset(nextState).onSpellTrapTriggered?.(...)`.
   - Implement `storeSpellInGlyphSeal`, `affixGlyphSeal`, `triggerStoredSpellTrap`, `recallBoundWeaponToHand`, `shapeMatterItem`, `revertShapedMatterItem` in `item_utility_resolvers.ts`.
   - Wire `onProjectileImpact` and `onSpellTrapTriggered` on `dnd35eRuleset` in `src/rulesets/dnd35e/dnd35e_ruleset.ts`.

### Step 2 — Tier 2 Cartridge Wiring (Action Budget, Ranged, Item SLAs, Skills, Bane)
1. **`src/rulesets/dnd35e/cartridge/action_budget_hydration.ts`:**
   - Extend `resolveDrawWeaponActionCost` so after checking actor-wide `DND35E_RULE_KEY.DrawWeaponFreeAction`, it checks `itemEntityId.attachedSockets` for `socketDescriptor.grantsFreeDraw === true` or `crystal:quick_draw` (never mutating actor state!).
2. **`src/rulesets/dnd35e/equipment/weapon_profile_parser.ts` & `src/rulesets/dnd35e/cartridge/dnd35e_ranged_adapter.ts`:**
   - Expose `isReturning` (from `weaponStats.returning`, `enhancements`, or attached sockets `grantsReturning` / `crystal:returning`) and `ammunitionType` on `ResolvedWeaponProfile`.
   - Default `weaponReturned` in `dnd35e_ranged_adapter.ts` to `options.returning ?? attackerEval.resolvedWeapons.primaryWeapon.isReturning === true`.
   - Validate `ammo:<ammunitionType>` compatibility when both weapon `ammunitionType` and `ammoItemEntityId` are provided.
   - Read `bane`'s `conditionalExtraDamageDice` from `sysEnhancements['bane']` (fallback `'2d6'`).
3. **`src/rulesets/dnd35e/cartridge/dnd35e_equipped_item_dag.ts`:**
   - Read `bane`'s `conditionalEnhancementBonusDelta` from `sysEnhancements['bane']` (fallback `2`).
4. **`src/rulesets/dnd35e/equipment/item_activation.ts`:**
   - When `ability.spellLikeSpellId` is set, invoke `castDnD35eSpell` with `asSpellLike: true`, `casterLevelOverride: ability.spellLikeCasterLevel`, targeting optional `targetPos` or actor's current position.
5. **`src/rulesets/dnd35e/skills/living_world_field_skills.ts` & `src/rulesets/dnd35e/skills/dungeon_skill_verbs.ts`:**
   - Push `'skill_context:tracking'` in `living_world_field_skills.ts` when `mode === 'track'`.
   - Add `hasActorCarriedToolWithTag` (`'thieves_tools'`) in `dungeon_skill_verbs.ts`, applying `IMPROVISED_TOOL_SKILL_PENALTY = -2` on `unlock` (`open_lock`) and `disarm` (`disable_device`) when absent, and honor `probeReachFt` alongside `reach_probe` in `probe`.

### Step 3 — Tier 3 Data Parity (`public/data/rulesets/dnd35e/`)
- **Items (26 files):**
  - `bottle_of_air.json`: add `immunities: ["effect:poison+vector:inhaled", "gas", "suffocation", "drowning"]`.
  - `belt_of_dwarvenkind.json`: `context:stonework` → `skill_context:stonework`; add DMG `-2` competence CHA penalty vs non-dwarf/gnome/halfling creatures.
  - `lens_of_detection.json`: `context:tracking` → `skill_context:tracking`.
  - `expandable_pole.json`: add `reach_probe` tag + `probeReachFt: 11`, remove dead `probe_reach:11ft`.
  - `everburning_torch.json`, `candle.json`, `common_lamp.json`: add declarative `lightSource` blocks (`defaultLit: true, requiresIgnition: false` on `everburning_torch`; `refuelable_oil` on `common_lamp`).
  - `belt_of_giant_strength_plus{2,4,6}.json`, `potion_belt.json`: update `equippable.slot` to `"waist"` (and `"slot:waist"` tag on belts).
  - `darkwood_heavy_shield.json`: deduplicate `"shield"` tag.
  - `elven_chain.json`, `mithral_shirt.json`, `adamantine_breastplate.json`, `dwarven_plate.json`, `breastplate_of_command.json`: remove redundant pre-baked `armorStats` (inherited cleanly via `baseItemId`).
  - `crystal_of_return_{least,lesser,greater}.json`: add `grantsFreeDraw: true`, `callRangeFt: 30`, `grantsReturning: true` on `socketDescriptor`.
  - `longbow.json`, `shortbow.json`, `composite_longbow.json`, `composite_shortbow.json` (`ammunitionType: "arrow"`), `light_crossbow.json`, `heavy_crossbow.json`, `hand_crossbow.json` (`ammunitionType: "bolt"`), `sling.json` (`ammunitionType: "sling_bullet"`).
  - `acid_flask.json`, `alchemists_fire.json`, `holy_water.json`, `thunderstone.json`, `tanglefoot_bag.json`, `smokestick.json`, `oil_flask.json`, `flour_pouch.json`: populate full declarative `throwable` impact profiles.
  - `glyph_seal.json`, `glyph_seal_greater.json`: add `spellStorageProfile` (`maxSpellLevel: 2` / `5`, `triggerKind: "glyph_ward"`), remove dead `max_spell_level:*` tags.
  - `shapesand.json`: add `matterShaping: { checkAbility: "wis", checkDc: 16, maxWeightLbs: 12, forbidMagical: true }`, remove dead `wis_dc:16` tag.
- **`item_enhancements.json`:**
  - `bane`: add `conditionalEnhancementBonusDelta: 2`, `conditionalExtraDamageDice: "2d6"`, `requiresDesignatedCreatureType: true`.
  - `holy` & `unholy`: add opposite-aligned `negative_levels: 1` modifiers.
  - `brilliant_energy`: replace dead `light_source:20ft` with `light_radius_ft:20` + `permanent_light`.
- **`crafting_rules.json`:**
  - Add `"back"` to `allowedSlots` for `ability_cha`, `deflection_bonus`, and `resistance_saves`.

### Step 4 — Auditor Blindspots, Tests, Verification & SSOT Sync
1. Update `scripts/audit-content-parity/src_consumer_index.ts` and `ruleset_checks.ts` for verified live fields/tags (so M250 drops from **58 findings → 0 findings**!).
2. Regenerate `docs/dnd35e/CONTENT_PARITY_REPORT.md` & `docs/dnd35e/content_parity_baseline.json` via `bun scripts/audit-content-parity.ts --write`.
3. Update `tests/scripts/audit_content_parity.test.ts` (`m250Issues === []` in positive calibration, fresh negative calibration target).
4. Write `tests/dnd35e/m250_items_enhancements_crafting_parity.test.ts` covering all 5 live-pipeline suites above.
5. Update `docs/ssot/ssot_dnd35e.json`, run `bun scripts/map-codebase.ts`, update `docs/MILESTONES.md`, and run all 8 stages of `bash ./verify.sh`.
