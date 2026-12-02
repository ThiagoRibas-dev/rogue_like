# Research Notes — Milestone 207: Test Suite Domain Consolidation, Shared Live-Pipeline Helpers & Cross-Concern Integration Suites

**Date:** 2026-12-01  
**Target Milestone:** Milestone 207 (Phase 55) — Test Suite Domain Consolidation & Cross-Concern Integration Suites  
**Baseline Inventory:** `101` `.test.ts` / `.test.tsx` files (`102` total files including `tests/helpers.ts`), `50,035` lines, `643` executed tests (`11,165` assertions) passing across all 8 stages of `./verify.sh`.

---

## 1. Rules & Standards Reiteration (`AGENTS.md` & `docs/ARCHITECTURE.md`)

- **Small, Scoped Refactor (`Rule #13`):** Zero behavioral changes or refactors inside `src/` runtime modules. Milestone 207 is strictly scoped to `tests/` (and verifying tooling/SSOT parity remains green).
- **Zero Dropped Tests or Weakened Assertions:** Every existing `describe`/`test`/`it` case and assertion across all 101 legacy test files must survive reorganization and file consolidation intact.
- **Cascading Effects First (`Rule #15`):** Map upstream, downstream, and lateral consequences of directory-depth changes (`__dirname`, relative imports into `src/` and `scripts/`, `knip.json`, `bun test` discovery) before moving a single file.
- **Zero Content-ID Branching (`Rule #21`):** Shared test helpers in `tests/_helpers/` accept declarative IDs/configs from callers rather than hardcoding game-content branches.
- **Authentic Live-Pipeline Helpers (`Rule #22`):** Shared D&D 3.5e builder helpers (`createLiveDnD35eActor`, `levelUpActorTo`, `giveAndEquipItem`, `setPreparedSpellOnActor`) must invoke `applyCharacterCreationToPlayer` and `applyLevelUpToActor` rather than assembling synthetic `DnD35EntityData` blobs.
- **Single-Point-of-Contact Fixtures (`Rule #23`):** Extract duplicated setup primitives into canonical `tests/_helpers/` modules instead of copying `getPlayerId`, `makeKeyEvent`, `giveAndEquipItem`, `createRealPlayerEntity`, and `levelUpActorTo` across 4–8 test files.
- **Strict TypeScript Discipline:** Zero `any` types, explicit return types on all exported/local helpers, no `undefined` assigned to `exactOptionalPropertyTypes` optional fields, no magic values, and clean early returns.

---

## 2. Tooling, Path-Depth & Infrastructure Audit

| Tool / Config | Scope / Behavior | Impact of Subdirectory Reorganization | Action Needed |
| :--- | :--- | :--- | :--- |
| **`bun test`** (`package.json`) | Recursively discovers `tests/**/*.test.{ts,tsx}` across arbitrary folder depth | Works natively with 1-level (`tests/<domain>/`) and 2-level (`tests/dnd35e/<subdomain>/`) paths | None |
| **`knip.json`** | `entry: ["tests/**/*.test.ts", "tests/**/*.test.tsx", "scripts/**/*.ts"]`; `project: [..., "tests/**/*.ts", "tests/**/*.tsx", ...]` | Already recursive (`**`); handles `tests/_helpers/*.ts` and nested suites automatically | None (verify `[5/8] lint:deadcode` passes with 0 orphaned helper exports) |
| **`tsconfig.json`** | `"include": ["src/**/*"]` | Does not type-check `tests/`, though IDE/Bun strictness applies | Keep helper exports strictly typed with zero `any` |
| **`verify.sh` Stages `[1..5/8]` & `[7..8/8]`** | `tsc --noEmit`, `prettier`, `eslint`, `depcruise`, `check-file-length`, `vite build`, `scripts/run-validator.ts` | Scope strictly to `src/`, `public/data/`, and `docs/ssot/` | None; zero `src/` changes means SSOT registries stay unchanged |
| **`tests/helpers.ts` (`__dirname`)** | Line 25 computes `const ROOT = join(__dirname, '..')` assuming 1 level below repo root | **Breaks if moved to `tests/_helpers/fixtures.ts`** without adjusting depth to `join(__dirname, '..', '..')` | Update to `join(__dirname, '..', '..')` and export `REPO_ROOT` |
| **10 `process.cwd()` Test Files** | `console_ui_architecture`, `currency_trade_and_campaign`, `dnd35e_m117_spells`, `dnd35e_m125_blade_tempest`, `dnd35e_phase22_bestiary`, `hud_rest_and_display_name`, `phase49_automap3d`, `phase53_m201_registries_psychology_spoc`, `sprite_mapping`, `ssot_registry_parity` | Already resolve disk assets from `process.cwd()`, which is depth-independent | None for path resolution (only rewrite TS module imports) |
| **Non-`src/` Script Imports** | `phase49_automap3d.test.tsx` imports `../scripts/visualize-campaign.ts` & `../scripts/visualize_campaign_html.ts`; `ssot_registry_parity.test.ts` imports `../scripts/ssot_parity.ts` | Depth increases by 1 (`../scripts/` → `../../scripts/`) when moved to `tests/ui/` and `tests/core/` | Rewrite relative paths when moving |
| **Test Source Import Depth** | Currently `from '../src/...'` and `from './helpers.ts'` | 1-level folders (`tests/<domain>/`) use `../../src/` & `../_helpers/`; 2-level folders (`tests/dnd35e/<sub/>`) use `../../../src/` & `../../_helpers/` | Rewrite all relative imports deterministically during move |

---

## 3. Existing Primitives & Fragmentation Audit (`Rule #23`)

### Existing Canonical Helper (`tests/helpers.ts`, 300 lines)
Currently exports only 4 functions + 1 constant:
- `DEFAULT_TEST_RNG_SEED = 42`
- `loadCampaignFromDisk(id)` (cached campaign loader + parent ruleset systemContent + sprite packs)
- `buildGameState(campaign, rngSeed)` (generates starting area and spawns `'player'`)
- `makeRecordingDisplay(width, height)`
- `deepFreezeGameState(value)`

### Audited Local Helper Duplication Across `tests/`
Scanning all 101 test files revealed widespread duplication of boilerplate helpers:

| Duplicated Function Name | Occurrences | Files Containing Local Copy |
| :--- | :--- | :--- |
| `getPlayerId` / `findPlayerId` | **8 files** | `currency_trade_and_campaign`, `m166_ui_inspect_reach_verbmenu`, `m167_dnd35e_mechanics_and_content_parity`, `m168_active_buffs_debuffs_duration_ui`, `phase53_m203_friendly_fire_spoc`, `reputation_standing`, `companion_ai_commands`, `phase50_ux_languages_keybinds` |
| `mustLevelUp` / `levelUpActorTo` | **8 files** | `phase51_phaseC`, `phase51_phaseD`, `phase51_phaseE1`, `phase51_phaseF4`, `phase51_phaseF1`, `phase51_phaseF2`, `phase51_phaseF3`, `phase51_phaseF5` |
| `createRealPlayerEntity` / `createRealActor` | **7 files** | `phase51_phaseC`, `phase51_phaseD`, `phase51_phaseE1`, `phase51_phaseE2`, `phase51_phaseF1`, `phase51_phaseF2`, `phase51_phaseF5` |
| `giveAndEquipItem` | **5 files** | `phase51_phaseC`, `phase51_phaseD`, `phase51_phaseE1`, `phase51_phaseF2`, `phase51_phaseF3` |
| `makeKeyEvent` | **4 files** | `input_scope_and_keymap`, `m166_ui_inspect_reach_verbmenu`, `phase49_automap3d`, `phase50_ux_languages_keybinds` |
| `buildOpenArenaState` | **3 files** | `companion_ai_commands`, `dnd35e_npc_action_budget`, `dnd35e_size_footprint_movement` |
| `setPreparedSpellOnActor` | **3 files** | `phase51_phaseF1`, `phase51_phaseF2`, `phase51_phaseF3` |
| `setMapTileAt` | **2 files** | `m154_terrain_fields_hazards`, `m155_acoustics_light_stealth` |
| `buildWatchtowerState` | **2 files** | `m177_fov3d_light_peeking`, `m178_hpa_region_flow_field` |
| `findOpenNeighborTile` | **2 files** | `phase51_phaseC_classes_smites_companions`, `phase51_phaseD_tome_of_battle` |
| `buildClericDraft` | **2 files** | `phase51_phaseF2_track6_1_6_2_spells`, `phase51_phaseF3_track6_3_6_4_spells` |
| `makeClassTrack` | **2 files** | `dnd35e_m136_acf_mechanics`, `dnd35e_m137_acf_mechanics` |
| `spawnActor` | **2 files** | `phase51_phaseE7_myn_benchmark`, `phase53_m203_friendly_fire_spoc` |

### Proposed `tests/_helpers/` SPOC Architecture (3 Modules)
1. **`tests/_helpers/fixtures.ts`** (supersedes `tests/helpers.ts`):
   - `REPO_ROOT`, `DEFAULT_TEST_RNG_SEED`, `loadCampaignFromDisk`, `buildGameState`, `makeRecordingDisplay`, `deepFreezeGameState`
   - Plus exact shared Console primitives: `getPlayerId`, `findOpenNeighborTile`, `setMapTileAt`, `buildOpenArenaState`
2. **`tests/_helpers/dnd35e_live.ts`**:
   - Authentic `Rule #22` live builders: `createLiveDnD35eActor` (`applyCharacterCreationToPlayer`), `levelUpActorTo` (`applyLevelUpToActor`), `giveAndEquipItem`, `setPreparedSpellOnActor`, `buildClericDraft`
3. **`tests/_helpers/ui_dom.ts`**:
   - Shared `makeKeyEvent` keyboard-event builder and lightweight UI/DOM harness helpers.

> **Safety Boundary:** Only **exact semantic duplicates** are migrated onto canonical SPOCs where parameter shapes match cleanly; bespoke domain-specific fixture builders inside existing tests remain untouched unless identical, avoiding accidental behavioral drift. New `tests/integration/` and future Phase 56+ tests will use the promoted `src/` SPOCs and `tests/_helpers/` natively.

---

### 3.5 Live-Code SPOC Promotion Audit (`Rule #23` Across `src/` & `tests/`)

Comparing the duplicated test helpers directly against `src/` revealed three distinct buckets — showing that several "test helpers" were either bypassing existing live SPOCs or filling real missing gaps in `src/`:

#### Bucket 1: Live `src/` SPOCs Already Exist — Legacy Tests Were Bypassing Them
- **`setMapTileAt` (2 files: `m154`, `m155`)** → `src/map/map_accessor.ts:212` **already exports 3D-aware `setTileIdAt(map, x, y, tileId, z = 0)`** (used by `structural_support.ts`, `fluid_physics.ts`, and `temperature_physics.ts`). The test helper mapped only 2D `map.tiles` and bypassed `zSlices` / `chunkGrid`.
- **`setPreparedSpellOnActor` (3 Phase 51 files: `F1`, `F2`, `F3`)** → `src/rulesets/dnd35e/magic/spellbook_actions.ts` already owns canonical spellbook hydration & persistence (`ensureHydratedClassSlots`, `prepareOpenDnD35Slot`, `persistUpdatedSpellbookSlots`), while interactive `prepareSpellIntoSlot` intentionally enforces rest-safety + 15-minute world clock advancement. Adding a programmatic `hydratePreparedSpellSlot` SPOC in `spellbook_actions.ts` lets NPC caster spawn hydration and live tests populate prepared slots without raw `preparedSlots` array mutation.

#### Bucket 2: Missing Live `src/` SPOCs Exposed by Test Duplication
1. **`getPlayerEntityId(state)` & `isPlayerEntity(state, id)` → `src/core/ecs/ecs_core.ts` (re-exported via `src/core/ecs.ts`):**
   - Not only did **8 test files** reinvent `getPlayerId` / `findPlayerId`, live `src/` repeats inline `ComponentType.Player` lookups **96 times** (e.g., `src/core/input/mouse_input.ts` L238/L263/L278, `src/core/input/input_scope_manager.ts` L186, `src/core/auto_pause_signals.ts` L235, `src/core/auto_pause.ts` L28, `src/core/game-loop.ts` L233/L241, `src/systems/inventory.system.ts` L249). Currently `getPlayerId()` only exists as a DOM-session singleton in `src/core/session/session_dom.ts:41`.
2. **`findOpenAdjacentTile(state, origin, options?)` → `src/map/map_accessor.ts`:**
   - `map_accessor.ts` currently exports only `findRandomWalkableCoord` (whole-map random), lacking a deterministic adjacent/nearest open tile finder needed for summons, companions, drops, future M212 offspring placement, and M215 cohort materialization.
   - Inspecting the local `findOpenNeighborTile` in `tests/` also exposed a stale bug (`state.map.tiles[cy]?.[cx]` and `state.campaign.terrain`, incompatible with 1D `GameMap.tiles` + `campaign.tiles`). Placing `findOpenAdjacentTile` in `map_accessor.ts` (using `isInMapBounds`, `getTileDefAt`, `state.spatialIndex.get(toSpatialKey(...))`, and `state.components` with zero ECS import / zero circular dependency) solves this once cleanly.
3. **`grantAndEquipItemToActor(state, recipientId, itemId)` → `src/systems/inventory.system.ts`:**
   - `inventory.system.ts:231` already exports `grantItemToActorInventory` and already imports `processEquipItemIntent` from `./inventory/equipment_slots.ts`. Adding `grantAndEquipItemToActor` gives both live spawning/ritual/quest code and tests a single canonical grant + equip helper (`giveAndEquipItem` was duplicated in **5 test files**).
4. **Deferred to M211/M215 (`levelUpActorTo`):** Programmatic multi-level progression sits naturally in `tests/_helpers/dnd35e_live.ts` for M207 and will promote cleanly into `src/rulesets/dnd35e/builder/` once M211 (Leadership cohorts) / M215 (DMG Table 5–3 NPC promotion) defines live NPC progression policies.

#### Bucket 3: Pure Test Infrastructure (Strictly `tests/_helpers/`)
- `loadCampaignFromDisk` (Node `fs.readFileSync` fixture loader + cache)
- `buildGameState`, `buildOpenArenaState` (headless blank state / open arena builders)
- `makeRecordingDisplay`, `deepFreezeGameState`, `makeKeyEvent` (test spies, deep-freeze immutability trap, synthetic DOM key events)
- `createLiveDnD35eActor`, `levelUpActorTo`, `buildClericDraft` (live builder conveniences over `applyCharacterCreationToPlayer` / `applyLevelUpToActor`)

---

## 4. Complete 101-File Domain Mapping & Overlap / Consolidation Audit

All **101** legacy test files map cleanly into **9 domain groups** (with `dnd35e/` partitioned into 5 logical subdomains). **12 safe consolidations** merge closely paired / incremental bug-fix or split milestone files (`101 → 88` domain files, **-13 files**, **0 dropped tests**), plus **4 new cross-concern integration suites** in `tests/integration/` (**92 total test files** + 3 `_helpers` modules).

### Summary Counts by Target Directory
| Directory | Before | Merges / New | After | Notes |
| :--- | :---: | :---: | :---: | :--- |
| `tests/_helpers/` | 1 (`helpers.ts`) | Split into 3 | **3** | `fixtures.ts`, `dnd35e_live.ts`, `ui_dom.ts` |
| `tests/core/` | 14 | 3 merges | **11** | Invariants, Save/Transitions, Protocol Keys, ECS, Validators, SSOT |
| `tests/world/` | 12 | 1 merge | **11** | Cellular physics, Chunk streaming, 3D voxel/FOV/HPA*, Legends/Macro, Portals |
| `tests/combat/` | 7 | 0 merges | **7** | Movement/charge, rest pressure, fields, acoustics/stealth, durability, feedback, FF |
| `tests/social/` | 7 | 1 merge | **6** | Psychology/needs/registries, Standing, Quests, SocialGraph, SocialActions, Deeds/Secrets |
| `tests/ai/` | 3 | 0 merges | **3** | Colony labor, Companion commands, Utility AI & Schedules |
| `tests/economy/` | 1 | 0 merges | **1** | Currency, Trade & Campaign economy |
| `tests/ui/` | 15 | 2 merges (3->1, 2->1) | **12** | Canvas/Renderer/Viewport, Preact Runtime/Primitives, Modals, Editor, Automap3D, Input |
| `tests/dnd35e/character_builder/` | 12 | 1 merge | **11** | Cartridge pyramid, Classes/Multiclass/Builder, ACFs, Feats, Skills, Core rules |
| `tests/dnd35e/combat/` | 13 | 1 merge | **12** | Equipment & strike modifiers, Attack DAG/grip, Combat lifecycle, ToB, Reactions |
| `tests/dnd35e/magic/` | 12 | 3 merges | **9** | SRD grimoire/domains, Casting, Slots, Magic items, Incarnum, Psionics, Breath, Track 6 |
| `tests/dnd35e/morality_vows/` | 1 | 0 merges | **1** | Exalted BoED vows & `InvariantTrackComponent` *(future M209 Cleric/Paladin/Druid home)* |
| `tests/dnd35e/bestiary_benchmarks/` | 4 | 0 merges | **4** | Races/Templates bestiary, Showcases, Myn & L20 Triel/Remi/Myn benchmarks |
| `tests/integration/` | 0 | **+4 new** | **4** | Cross-concern conjunction suites |
| **TOTAL Test Files** | **101** | **-13 + 4** | **92** | **0 dropped tests; +4 new multi-system conjunction suites** |

---

### Complete 1-to-1 Legacy File Mapping Table

#### A. `tests/core/` (14 → 11 files)
| Legacy File(s) | Tests | Action | Target File in `tests/core/` |
| :--- | :---: | :--- | :--- |
| `ruleset_registry.test.ts` (3) + `ruleset_invariants.test.ts` (1) | 4 | **Merge** | `ruleset_contract.test.ts` |
| `area_transition_integrity.test.ts` (1) + `floor_transition_entity_id_and_loader.test.ts` (4) | 5 | **Merge** | `area_transitions_and_loader.test.ts` |
| `protocol_keys_and_dr_bypass.test.ts` (4) + `phase52_m199_protocol_hygiene.test.ts` (4) | 8 | **Merge** | `protocol_keys_and_hygiene.test.ts` |
| `determinism_replay.test.ts` | 1 | Move | `determinism_replay.test.ts` |
| `dirty_domains.test.ts` | 4 | Move | `dirty_domains.test.ts` |
| `m173_ecs_spatial_batch.test.ts` | 5 | Move & rename | `ecs_spatial_batch.test.ts` |
| `ruleset_validators.test.ts` | 16 | Move | `ruleset_validators.test.ts` |
| `save_roundtrip.test.ts` | 2 | Move | `save_roundtrip.test.ts` |
| `ssot_registry_parity.test.ts` | 3 | Move | `ssot_registry_parity.test.ts` |
| `state_immutability.test.ts` | 1 | Move | `state_immutability.test.ts` |
| `unified_round_clock.test.ts` | 6 | Move | `unified_round_clock.test.ts` |

#### B. `tests/world/` (12 → 11 files)
| Legacy File(s) | Tests | Action | Target File in `tests/world/` |
| :--- | :---: | :--- | :--- |
| `legends_worldgen.test.ts` (3) + `macro_world_worker.test.ts` (5) | 8 | **Merge** | `macro_world_and_legends.test.ts` |
| `cellular_physics.test.ts` | 7 | Move | `cellular_physics.test.ts` |
| `dnd35e_day_night_environment.test.ts` | 7 | Move & rename | `day_night_environment.test.ts` |
| `edge_transition_portals.test.ts` | 9 | Move | `edge_transition_portals.test.ts` |
| `m174_world_chunk_accessor.test.ts` | 4 | Move & rename | `world_chunk_accessor.test.ts` |
| `m175_chunk_streaming.test.ts` | 10 | Move & rename | `chunk_streaming.test.ts` |
| `m176_voxel_z_gravity.test.ts` | 6 | Move & rename | `voxel_z_gravity.test.ts` |
| `m177_fov3d_light_peeking.test.ts` | 4 | Move & rename | `fov3d_light_peeking.test.ts` |
| `m178_hpa_region_flow_field.test.ts` | 4 | Move & rename | `hpa_region_flow_field.test.ts` |
| `site_materializer.test.ts` | 5 | Move | `site_materializer.test.ts` |
| `terrain_sculpting.test.ts` | 3 | Move | `terrain_sculpting.test.ts` |

#### C. `tests/combat/` (7 → 7 files)
| Legacy File | Tests | Action | Target File in `tests/combat/` |
| :--- | :---: | :--- | :--- |
| `m152_displacement_charge.test.ts` | 6 | Move & rename | `displacement_charge.test.ts` |
| `m153_rest_pressure_logistics.test.ts` | 8 | Move & rename | `rest_pressure_logistics.test.ts` |
| `m154_terrain_fields_hazards.test.ts` | 8 | Move & rename | `terrain_fields_hazards.test.ts` |
| `m155_acoustics_light_stealth.test.ts` | 5 | Move & rename | `acoustics_light_stealth.test.ts` |
| `m156_durability_spellbooks_ecology.test.ts` | 5 | Move & rename | `durability_spellbooks_ecology.test.ts` |
| `phase52_m200_action_feedback.test.ts` | 5 | Move & rename | `action_affordability_feedback.test.ts` |
| `phase53_m203_friendly_fire_spoc.test.ts` | 6 | Move & rename | `friendly_fire_spoc.test.ts` |

#### D. `tests/social/` (7 → 6 files)
| Legacy File(s) | Tests | Action | Target File in `tests/social/` |
| :--- | :---: | :--- | :--- |
| `psychology_engine.test.ts` (3) + `phase53_m201_registries_psychology_spoc.test.ts` (7) | 10 | **Merge** | `psychology_needs_registries.test.ts` |
| `reputation_standing.test.ts` | 6 | Move | `reputation_standing.test.ts` |
| `quest_lifecycle.test.ts` | 5 | Move | `quest_lifecycle.test.ts` |
| `phase54_m204_social_graph_opinion.test.tsx` | 8 | Move & rename | `social_graph_opinion.test.tsx` |
| `phase54_m205_social_actions_exclusivity.test.ts` | 7 | Move & rename | `social_actions_dialogue.test.ts` |
| `phase54_m206_deeds_secrets_hooks.test.tsx` | 5 | Move & rename | `deeds_secrets_hooks.test.tsx` |

#### E. `tests/ai/` (3 → 3 files) & `tests/economy/` (1 → 1 file)
| Legacy File | Tests | Action | Target File |
| :--- | :---: | :--- | :--- |
| `colony_labor.test.ts` | 3 | Move | `tests/ai/colony_labor.test.ts` |
| `companion_ai_commands.test.ts` | 10 | Move & rename | `tests/ai/companion_commands.test.ts` |
| `phase53_m202_utility_ai_schedules.test.ts` | 6 | Move & rename | `tests/ai/utility_ai_schedules.test.ts` |
| `currency_trade_and_campaign.test.ts` | 23 | Move & rename | `tests/economy/currency_trade_campaign.test.ts` |

#### F. `tests/ui/` (15 → 12 files)
| Legacy File(s) | Tests | Action | Target File in `tests/ui/` |
| :--- | :---: | :--- | :--- |
| `canvas_mount.test.ts` (1) + `renderer.test.ts` (5) + `viewport_resize.test.ts` (3) | 9 | **Merge** | `canvas_renderer_viewport.test.ts` |
| `ui_runtime_mount.test.tsx` (2) + `ui_primitives_focus.test.tsx` (5) | 7 | **Merge** | `ui_runtime_primitives.test.tsx` |
| `console_ui_architecture.test.ts` | 9 | Move | `console_ui_architecture.test.ts` |
| `hud_rest_and_display_name.test.ts` | 5 | Move & rename | `hud_rest_display_name.test.ts` |
| `input_scope_and_keymap.test.ts` | 5 | Move & rename | `input_scope_keymap.test.ts` |
| `legends_modal.test.tsx` | 4 | Move | `legends_modal.test.tsx` |
| `m166_ui_inspect_reach_verbmenu.test.ts` | 5 | Move & rename | `inspect_reach_verbmenu.test.ts` |
| `m168_active_buffs_debuffs_duration_ui.test.ts` | 4 | Move & rename | `active_buffs_duration_ui.test.ts` |
| `phase44_preact_editor.test.tsx` | 7 | Move & rename | `campaign_editor.test.tsx` |
| `phase49_automap3d.test.tsx` | 7 | Move & rename | `automap3d.test.tsx` |
| `phase50_ux_languages_keybinds.test.tsx` | 5 | Move & rename | `ux_languages_keybinds.test.tsx` |
| `sprite_mapping.test.ts` | 7* | Move | `sprite_mapping.test.ts` |

*(Note: `sprite_mapping.test.ts` runs loop-expanded cases per sprite campaign — 8 runtime tests for 7 regex matches.)*

#### G. `tests/dnd35e/character_builder/` (12 → 11 files)
| Legacy File(s) | Tests | Action | Target File in `tests/dnd35e/character_builder/` |
| :--- | :---: | :--- | :--- |
| `dnd35e_feats_m114.test.ts` (5) + `dnd35e_feat_mechanics_fixes.test.ts` (6) | 11 | **Merge** | `feats_registry_and_mechanics.test.ts` |
| `dnd35e_cartridge.test.ts` | 9 | Move & rename | `cartridge_pyramid.test.ts` |
| `dnd35e_classes_builder.test.ts` | 19 | Move & rename | `classes_builder.test.ts` |
| `dnd35e_m129_actor_symmetry.test.ts` | 7 | Move & rename | `actor_symmetry.test.ts` |
| `dnd35e_m136_acf_mechanics.test.ts` | 8 | Move & rename | `acf_combat_and_flanking.test.ts` |
| `dnd35e_m137_acf_mechanics.test.ts` | 14 | Move & rename | `acf_druid_sorcerer_bard.test.ts` |
| `dnd35e_multiclass_and_builder.test.ts` | 5 | Move & rename | `multiclass_builder.test.ts` |
| `dnd35e_phase21_primitives.test.ts` | 21 | Move & rename | `primitives_chassis_templates.test.ts` |
| `dnd35e_skills_matrix.test.ts` | 6 | Move & rename | `skills_matrix.test.ts` |
| `phase51_phaseA_core_rules.test.ts` | 8 | Move & rename | `core_rules_metamagic_tricks.test.ts` |
| `phase51_phaseC_classes_smites_companions.test.ts` | 5 | Move & rename | `classes_smites_companions.test.ts` |

#### H. `tests/dnd35e/combat/` (13 → 12 files)
| Legacy File(s) | Tests | Action | Target File in `tests/dnd35e/combat/` |
| :--- | :---: | :--- | :--- |
| `dnd35e_equipment_m115.test.ts` (20) + `dnd35e_m115_1.test.ts` (7) | 27 | **Merge** | `equipment_and_strike_modifiers.test.ts` |
| `dnd35e_combat_traversal_wiring.test.ts` | 10 | Move & rename | `combat_traversal_grip.test.ts` |
| `dnd35e_incursion_enhancements.test.ts` | 6 | Move & rename | `incursion_tactical_enhancements.test.ts` |
| `dnd35e_m125_blade_tempest.test.ts` | 7 | Move & rename | `stances_auras_retaliation.test.ts` |
| `dnd35e_m126_lifecycle_pipeline.test.ts` | 5 | Move & rename | `lifecycle_combat_exchange.test.ts` |
| `dnd35e_npc_action_budget.test.ts` | 7 | Move & rename | `npc_action_budget.test.ts` |
| `dnd35e_size_footprint_movement.test.ts` | 9 | Move & rename | `size_footprint_movement.test.ts` |
| `m179_dnd35e_3d_mechanics.test.ts` | 4 | Move & rename | `mechanics_3d.test.ts` |
| `phase51_phaseB_items_crafting.test.ts` | 7 | Move & rename | `items_sockets_crafting.test.ts` |
| `phase51_phaseD_tome_of_battle.test.ts` | 8 | Move & rename | `tome_of_battle_maneuvers.test.ts` |
| `phase51_phaseF1_reactive_interception.test.tsx` | 5 | Move & rename | `reactive_interception.test.tsx` |
| `phase51_phaseF5_audit_remediation.test.ts` | 11 | Move & rename | `reactive_and_spell_audit_regressions.test.ts` *(kept separate — 912 lines of non-redundant prompt/reaction/aura checks)* |

#### I. `tests/dnd35e/magic/` (12 → 9 files), `morality_vows/` (1 → 1), `bestiary_benchmarks/` (4 → 4)
| Legacy File(s) | Tests | Action | Target File |
| :--- | :---: | :--- | :--- |
| `dnd35e_m116_spells.test.ts` (8) + `dnd35e_m117_spells.test.ts` (6) | 14 | **Merge** | `tests/dnd35e/magic/srd_grimoire_and_domains.test.ts` |
| `phase51_phaseE1_incarnum.test.ts` (5) + `phase51_phaseE2_incarnum_ui.test.tsx` (3) | 8 | **Merge** | `tests/dnd35e/magic/incarnum_engine_and_ui.test.tsx` |
| `phase51_phaseE3_psionics.test.ts` (5) + `phase51_phaseE4_psionics_ui.test.tsx` (2) | 7 | **Merge** | `tests/dnd35e/magic/psionics_engine_and_ui.test.tsx` |
| `dnd35e_spell_casting.test.ts` | 6 | Move & rename | `tests/dnd35e/magic/spell_casting.test.ts` |
| `dnd35e_spellbook_slots.test.ts` | 6 | Move & rename | `tests/dnd35e/magic/spellbook_slots.test.ts` |
| `m167_dnd35e_mechanics_and_content_parity.test.ts` | 6 | Move & rename | `tests/dnd35e/magic/magic_items_and_spell_parity.test.ts` |
| `phase51_phaseE6_dragons_breath.test.ts` | 3 | Move & rename | `tests/dnd35e/magic/dragons_and_breath_weapons.test.ts` |
| `phase51_phaseF2_track6_1_6_2_spells.test.ts` | 8 | Move & rename | `tests/dnd35e/magic/spells_track_6_1_6_2.test.ts` |
| `phase51_phaseF3_track6_3_6_4_spells.test.ts` | 4 | Move & rename | `tests/dnd35e/magic/spells_track_6_3_6_4.test.ts` |
| `phase51_phaseE5_vows_sanctified.test.tsx` | 3 | Move & rename | `tests/dnd35e/morality_vows/vows_sanctified_invariants.test.tsx` |
| `dnd35e_phase22_bestiary.test.ts` | 23 | Move & rename | `tests/dnd35e/bestiary_benchmarks/bestiary_races_templates.test.ts` |
| `dnd35e_phase26_ui_and_showcase.test.ts` | 6 | Move & rename | `tests/dnd35e/bestiary_benchmarks/tactical_ui_and_showcase.test.ts` |
| `phase51_phaseE7_myn_benchmark.test.tsx` | 3 | Move & rename | `tests/dnd35e/bestiary_benchmarks/myn_dragon_benchmarks.test.tsx` |
| `phase51_phaseF4_l20_benchmark.test.tsx` | 4 | Move & rename | `tests/dnd35e/bestiary_benchmarks/l20_triel_remi_myn_benchmark.test.tsx` |

---

## 5. Cross-Concern Integration Gaps & Proposed `tests/integration/` Suites

Because legacy suites were authored per milestone, several critical **cross-cutting runtime loops** have never been exercised in a single unbroken live-pipeline sequence:

1. **`tests/integration/social_stealth_deeds_save.test.ts`** — *Disguise → Witnessed Deed → Secret/Gossip → Exposure → Religion/Trade → Save v3*:
   - Masked actor (`IdentityMaskComponent`) commits a stealth/witnessed offense (`evaluateWitnessedDeed`), accrues masked suspicion & unexposed `SecretRecord`, propagates via URR-gated `processGossipIntent`, gets exposed via `expose_secret` (linking true identity, incurring religion taboo/penance & standing loss), seeks `[Seek Counsel on Atonement]` + `prayAtAltarOrShrine`, trades with shared-deity merchant via Classic/D&D 3.5e attitude pipeline, and survives Save `v3` serialize/deserialize cleanly.
2. **`tests/integration/combat_3d_friendly_fire_social.test.ts`** — *3D LoS & Elevation → AoE Friendly Fire SPOC → Companion Betrayal → Grudge → Ruskin Procedural Dialogue*:
   - Multi-Z AoE blast checks 3D LoS (`has3DLineOfSight`) & `evaluateTargetingModeFriendlyFire`, hits an allied companion (`processReputationOnDamageEvents`), escalates through the 3-strike friendly-fire betrayal curve into `SocialGraphComponent` grudge + `ThoughtSlot.HitByFriendlyFire`, projects hostile `resolveEffectiveActorAttitude`, and shifts live procedural dialogue (`startDialogueWithEntity` / `composeProceduralDialogueLine`) into resentful refusal/confrontation lines.
3. **`tests/integration/dnd35e_vow_revocation_resurrection_social.test.ts`** — *Live Character Builder Vows → Breach → DAG Revocation → Death Archive → Atonement → Resurrection*:
   - Builds a real D&D 3.5e Exalted Vow hero via `applyCharacterCreationToPlayer` + `applyLevelUpToActor` (`tests/_helpers/dnd35e_live.ts`) alongside a bonded companion; witnesses an oath-breaking lethal deed (`evaluateWitnessedDeed` → `InvariantTrackComponent` `'violated'` + `onActorInvariantStateChanged` revoking Vow DAG AC/resistance bonuses); handles companion death into `GameState.deceasedActors` (`resolveActorDeathDisposition`); restores Vow benefits via atonement (`atoneInvariantTrack`) and resurrects the companion via exact-ID `restoreDeceasedActorToWorld` verifying bond preservation and transient-status hygiene.
4. **`tests/integration/world_schedule_catchup_determinism.test.ts`** — *Offscreen Analytical Catch-Up → Needs/Mood → Area Transitions → RNG/State Determinism*:
   - Runs two independent seeded worlds identically across multi-hour `advanceWorldTimeBulk`, offscreen `ScheduleComponent` place-anchor relocation, `NeedsComponent` monotonic sync (verifying in-FOV actors never teleport while offscreen actors relocate deterministically), `processChangeAreaIntent` return trip, and verifies byte-equivalent deterministic state snapshots (`serializeGameState`).

---

## 6. Cascading Effects Matrix (`Rule #15`)

| Change | Upstream | Downstream | Lateral |
| :--- | :--- | :--- | :--- |
| Promote `getPlayerEntityId` & `isPlayerEntity` (`ecs_core.ts` + `ecs.ts`) | `src/core/input/{mouse_input,input_scope_manager}.ts`, `src/core/auto_pause*.ts`, `src/core/game-loop.ts`, `src/systems/inventory.system.ts`, plus 8 test suites | Identical runtime behavior (`state.entities.find(...)` / `getComponent !== undefined`); zero `depcruise` or serialization change | Remaining minor `ComponentType.Player` reads across `src/` can progressively adopt `isPlayerEntity` / `getPlayerEntityId` |
| Add `findOpenAdjacentTile` (`map_accessor.ts`) | Live summons/drops/placement callers & `tests/dnd35e/` tests migrating from broken `findOpenNeighborTile` | 3D Z-aware walkable + optional occupancy check using `spatialIndex` + `Structural.isOpen` | Fixes stale `map.tiles[cy][cx]` + `campaign.terrain` test helper bug; complements existing `findRandomWalkableCoord` |
| Add `grantAndEquipItemToActor` (`inventory.system.ts`) | 5 D&D 3.5e test suites + future M211/M215 NPC loadout hydration | Reuses `grantItemToActorInventory` + `processEquipItemIntent` + `onActorGearChanged` cleanly | `src/systems/quest.system.ts` and `src/systems/trigger/player.ts` continue using `grantItemToActorInventory` when equipping isn't desired |
| Add `hydratePreparedSpellSlot` (`spellbook_actions.ts`) | Programmatic slot seeding & 3 Phase 51 test suites (replacing raw `preparedSlots` mutation) | Preserves `reconcilePreparedSlots`, `prepareOpenDnD35Slot`, & `preparedSpellIds` sync without bypassing rest safety on `prepareSpellIntoSlot` | Gameplay cast/rest prep via `prepareSpellIntoSpecificSlot` / `prepareSpellIntoSlot` stays 100% unchanged |
| Replace `tests/helpers.ts` with `tests/_helpers/{fixtures,dnd35e_live,ui_dom}.ts` | All test files importing `loadCampaignFromDisk`, `buildGameState`, `buildOpenArenaState`, `createLiveDnD35eActor`, `levelUpActorTo`, `makeKeyEvent` | `REPO_ROOT` (`join(__dirname, '..', '..')`) resolving `public/data/campaigns` & `public/data/rulesets`; `knip.json` (`tests/**/*.ts`) checking unused helper exports | Duplicate local helpers across legacy test files adopt canonical SPOCs cleanly |
| Move 101 test files into `tests/<domain>/` & `tests/dnd35e/<subdomain>/` + 12 merges (`101 → 88`) | Relative imports (`../src/` → `../../src/` or `../../../src/`; `../scripts/` → `../../scripts/`) | `bun test` recursive test discovery; exact test parity (`643` tests, `>= 11,165` assertions) | `docs/MILESTONES.md`, `docs/ssot/ssot_console.json`, `docs/ssot/ssot_dnd35e.json` (`map-codebase.ts`) |
| Add 4 `tests/integration/` suites | Consumes `src/` SPOCs + `tests/_helpers/` (`Rule #22`) | Raises suite count (`88 → 92`) covering multi-system conjunctions | Templates future Phase 56–62 integration suites |

---

## 7. Resolved Research Decisions

1. **Domain Taxonomy & Merges:** Approved **9-domain structure** (`_helpers`, `core`, `world`, `combat`, `social`, `ai`, `economy`, `ui`, `dnd35e/{character_builder,combat,magic,morality_vows,bestiary_benchmarks}`, `integration`) + **12 file consolidations** (`101 → 88` domain files + `4` new cross-concern integration suites = **`92` total test suites**, `0` dropped tests).
2. **Full Live-Code + Test SPOC Promotion Scope:** Approved promoting genuine missing engine/cartridge SPOCs into `src/` (`getPlayerEntityId` / `isPlayerEntity`, `findOpenAdjacentTile`, `grantAndEquipItemToActor`, `hydratePreparedSpellSlot`), replacing existing `setTileIdAt` bypasses, migrating `src/core/` callers cleanly, extracting `tests/_helpers/{fixtures,dnd35e_live,ui_dom}.ts`, and leaving custom one-off test fixtures inside legacy suites untouched.
