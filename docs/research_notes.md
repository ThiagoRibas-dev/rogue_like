# Milestone 224 Research Notes — Final Controls, Keybind & Diegetic UX Coherence Audit (Phase 62)

*Phase 1 Research Pass (`AGENTS.md` §1). Read-only codebase inspection completed; awaiting User confirmation at Gate 1 before Phase 2 Planning (`./docs/implementation_plan.md`).*

---

## 1. Problem Space & Empirical Baseline

Milestone 224 (`docs/MILESTONES.md:2970–2977`) is the closing controls, keybind, modal accessibility, and diegetic UX coherence audit for Post-M200 Five Pillars (Phases 53–61):

- **Task 224.1 — Unified Verb, Modal & Keybind Audit:**
  - Audit all newly added social/worship/crime/husbandry/farming/companion/living-world verbs, Homestead Resident/Policy Board modals, Companion `CommandGranularityTier` directives, targeting friendly-fire indicators, and `UIMode.CampaignEnding` screens across `modern` and `classic_vi` profiles.
  - Ensure 0 keybind collisions, consistent `primary | secondary | tertiary` command classification, clean verb menu grouping, and zero stale/hardcoded key hints.
- **Task 224.2 — Diegetic Feedback, Blocked-Action Polish & Final 8-Stage Verification:**
  - Verify every new social, worship, labor/farming/husbandry/construction/homestead, companion, corpse/disguise/light, taming, and resurrection action emits clear above-actor floating text (`reportActorActionBlocked` / `addAboveActorFloatingText`) and Chronicle feedback on failure, cooldown, or insufficient authority.
  - Confirm all raw numerical debug inspectors (social standing numbers, stress/mood scores, personality facets, secrets/hooks, AI utility) remain strictly gated behind `debugModeEnabled`.
  - Update `docs/ARCHITECTURE.md` and `docs/SSOT_*.md` registries, add `tests/ui/controls_ux_hygiene.test.tsx`, and pass all 8 stages of `./verify.sh`.

### Empirical Audit Findings (Verified Against Live Codebase)

#### A. Keybind Registry, Presets & Settings Migration (`src/core/input/*`, `src/core/settings.ts`, `KeybindMatrix.tsx`)
1. **Current Conflict Baseline (Live `bun -e` Diagnostic):**
   - Registered commands: **49** (`classic`), **53** (`dnd35e`). All 53 currently carry a valid `tier` (`primary | secondary | tertiary`).
   - Fresh preset conflict count via `commandRegistry.detectConflicts`: **0** across all 4 `(classic | dnd35e) × (modern | classic_vi)` combinations.
2. **BUG — `migrateSettingsPayload` Corrupted `classic_vi` Backfill (`src/core/settings.ts:194–223`):**
   - Verified empirically: loading `{ settingsVersion: 2, keybindPreset: 'classic_vi', commandBindings: {} }` backfills missing commands from `DEFAULT_SETTINGS.commandBindings` (**`modern`**!) instead of `buildPresetCommandBindings('classic_vi')`.
   - Result: `move.east` becomes `d` (instead of `l`), `panel.factions` becomes `j` (colliding with `move.south`), and `dnd35e:spellbook` becomes `b` (colliding with `move.sw`). Any `classic_vi` player upgrading across a release that adds new commands gets silently injected `modern` chords!
3. **Prime Key Waste & Dual-Key Anomaly:**
   - `panel.homestead` (`command_catalog.ts:422`) claims **two** prime single-letter defaults `[{ key: 'o' }, { key: 'p' }]` (`hud_dock.ui.ts:155` renders `fallbackBadge: 'O/P'`). Every other panel uses a single key. Recommending single-key `o` (keeping `p` free, with clean keybind revision migration for untouched default `[o, p]`).
4. **`KeybindMatrix.tsx` Bugs & Gaps:**
   - **Clear button bug (`KeybindMatrix.tsx:250–253`):** Calls `clearCommandSlot(cmd.id, 0)` twice, which fails to clear 3-chord commands (like movement `[ArrowUp, W, Numpad8]`), leaving slot 2 orphaned.
   - **Missing `'editor'` filter option (`KeybindMatrix.tsx:28–38`):** `CATEGORY_OPTIONS` omits `'editor'` even though `EDITOR_COMMANDS` are registered in `commandRegistry` and show under `'all'`.
   - **Inconsistent `modal_input.ts` vs `commandRegistry` wiring (`src/core/input/modal_input.ts`):** Mixes legacy `isAction(event, 'factions')` with v2 `commandId: 'panel.homestead'` on `MODAL_TOGGLE_MAPPINGS`; should unify on `commandId` so custom v2 bindings and presets always toggle modals reliably.
5. **Stale / Hardcoded Keycap Copy Across UI & Cartridges:**
   - `classic_ui_registration.tsx:134,150`: Help text claims **`Backspace` toggles Turn-Based vs RTwP** and **`[`/`]` cycle hotbar banks** — **both false!** (`[` and `]` are `camera.peek_z_up` / `camera.peek_z_down`; there is no `Backspace` RTwP toggle binding).
   - `dnd35e_ui_registration.tsx:255`: Hardcoded `'Press [U] to open advancement.'` — ignores `classic_vi` (`Shift+U`) and custom rebinds.
   - `TacticalScannerCard.tsx:48`: Hardcoded `'Hover or press [X] to examine tiles. Right-click or [V] for verbs.'` — ignores custom rebinds; should use `<Keycap commandId="..." />` or dynamic binding labels.
   - `HelpModal.tsx:328`: Hardcoded `(Alt+R, Alt+G, Alt+E, Alt+\`)` instead of live bindings.
   - `VerbMenuPopover.tsx:221`: Hardcoded `Cancel [Esc]`.
6. **Legacy v1 Campaign `keybinds.json` Drift:**
   - `public/data/campaigns/{default,shroudgarde,dnd35e-crypt}/keybinds.json` still ship v1 format (`"move_north": ["arrowup", "w", "k", "8"]`, `"debug_reveal_map": ["Alt+r"]`), whereas `realms-of-shroudgarde/keybinds.json` is `{}`. Because `initSettings` merges campaign `keybinds.json` through `migrateV1KeybindsToV2` onto `DEFAULT_SETTINGS.commandBindings`, keeping legacy v1 overrides in stock campaigns risks masking preset changes and confuses campaign authors.

#### B. Verb Menu, Grouping & Data-Driven Custom Verb Bug (`apply.system.ts`, `VerbMenuPopover.tsx`, `verbs.constants.ts`)
1. **BUG — Custom Campaign Verbs Silently Dropped (`src/systems/apply.system.ts:1249–1257`):**
   - `getVerbOptionsForTarget` does: `return VERBS.map((verb) => ({ verb, valid: validVerbs.has(verb) }))`.
   - Any custom campaign verb defined in `farmingVerbs`, `husbandryVerbs`, `pastureYields`, `socialActions`, or ruleset extensions returned by `getValidVerbsForTarget` is **silently dropped** from `VerbMenu` because it is not in the static `VERBS` array!
2. **BUG — `VerbMenuPopover` Auto-Focused Search Input Blocks `1–9` Numeric Selection:**
   - `VerbMenuPopover.tsx:86` auto-focuses the search `<input>`, so pressing `1`–`9` triggers `TextInputGuard` (`input_scope_manager.ts:205`) and types `"1"` into the search box instead of firing `modal_input.ts:310` numeric quick-pick — directly contradicting `HelpModal.tsx:88`!
3. **UX Coherence — Flat Raw `snake_case` List Across 67 Verbs (`VerbMenuPopover.tsx:161–205`):**
   - `verbs.constants.ts` has grown to **67 verbs** (Combat, Exploration/World, Social/Diplomacy, Worship/Religion, Companion Commands, Farming & Husbandry, Construction/Labor, Living-World Skills).
   - `VerbMenuPopover.tsx` renders an ungrouped flat list of raw internal IDs (`harvest_crop`, `collect_egg`, `order_attack`, `sleight_of_hand`, `forage_survival`) with **no category grouping**, **no human-readable display labels**, and **no `1–9` keycap badges**.
   - **Data-driven `socialActions` gap in `VerbMenu`:** `collectRawValidVerbsForTarget` exposes `talk`, `persuade`, `intimidate`, `trade`, `pickpocket`, `offer_food` (only via `VERBS`), etc., while richer social actions live in `DialogueModal` (`social_action_executor.ts`). We should clarify whether `VerbMenu` surfaces core social entrypoints (`talk`, `persuade`, `intimidate`, `trade`, `offer_food` / taming) while full social action palettes remain in `DialogueModal`, AND ensure any custom campaign verbs emitted by `getValidVerbsForTarget` appear with graceful fallback formatting (`formatVerbDisplayLabel`).

#### C. Modal Accessibility, `CampaignEndingModal`, `HomesteadModal` & Friendly-Fire Targeting UX
1. **BUG — `UIMode.CampaignEnding` Has ZERO Keyboard Escape / F1 Scope Support:**
   - `input_scope_manager.ts:189` skips `UIMode.CampaignEnding` with comment `"manage their own component-local Escape & navigation"`, **but neither `CampaignEndingModal.tsx` nor `ModalShell.tsx` implements a local `Escape` keydown listener!**
   - Furthermore, `input_scope_manager.ts:105–125` (`getActiveScopes`) returns `[]` for `UIMode.CampaignEnding`, so pressing `F1` shows zero contextual help.
   - `CampaignEndingModal.tsx` also lacks `Enter` / keyboard heir-selection support when `eligibleSuccessors.length > 0`.
2. **`HomesteadModal.tsx` Keyboard & Primitive Hygiene:**
   - Uses 5 raw `<Button>` elements for tabs (`HomesteadModal.tsx:538–550`) instead of the shared accessible `<Tabs />` primitive (`src/rendering/ui/primitives/Tabs.tsx`), losing `role="tablist"` and `ArrowLeft`/`ArrowRight`/`Home`/`End` roving keyboard navigation.
3. **Targeting Friendly-Fire Indicators Audit:**
   - Canvas overlay (`src/rendering/ui/tactical_overlay.ui.ts:276–342`) and `tactical_snapshot.ts:306–356` already project amber/crimson corner brackets, `!` exposure markers on affected allies, and cursor warning label (`friendlyFireWarning`).
   - **Gap:** `TacticalScannerCard.tsx` (the right-hand Inspect HUD card) does **NOT** mirror the active `friendlyFireWarning` when `targetingMode.active` is true! Players relying on screen-readable text or inspecting a crowded AoE blast radius only see the tiny 11px canvas label, not a clear diegetic warning line in `TacticalScannerCard`.
   - Also verify `gameplay_input.ts:217–227`: pressing `Enter` in `targeting_inspect` when `targetingMode.active` vs `inspectMode.active` has clean precedence (`combat.target_confirm` fires before `action.verb_menu`).

#### D. Blocked-Action Above-Actor Feedback Gap (Task 224.2)
Grep across all Phases 53–61 living-world systems confirmed **ZERO** calls to `reportActorActionBlocked` or `addAboveActorFloatingText`!

| System / File | Blocked / Failure Paths Found | Current Behavior | Missing Above-Actor Feedback |
| --- | --- | --- | --- |
| `social/social_action_executor.ts` | ~18 blocked/cooldown/refusal/bond/secret/hook/gift/taming-blocked paths (lines 1200–1575) | `addMessage` only (or dialogue reply only) | `reportActorActionBlocked` (`"Cooldown"`, `"No Gift"`, `"Refused"`, `"No Leverage"`, `"Cannot Tame"`, etc.) |
| `religion.system.ts` + `religion/clergy_rites.ts` + `apply.system.ts:622` | ~14 blocked paths (no altar, no offering, taboo/rejected offering, prayer cooldown, wrath, insufficient clergy authority/penance debt) | `addMessage` only | `reportActorActionBlocked` (`"No Offering"`, `"Prayer Cooldown"`, `"Taboo"`, `"Insufficient Authority"`) |
| `companion_commands.system.ts` | ~12 blocked paths (refuses order / insufficient `CommandGranularityTier`, no active companions, no hostile target, invalid gambit/stance) | `addMessage` only or silent `success: false` | `reportActorActionBlocked` (`"Order Refused"`, `"No Companions"`, `"No Target"`, `"Gambits Locked"`) |
| `labor/settlement.system.ts` + `settlement_policy.system.ts` + `workshop.system.ts` | ~9 blocked paths (insufficient rank/authority, unknown policy, missing materials/treasury/beds) | `addMessage` only or silent | `reportActorActionBlocked` (`"Insufficient Authority"`, `"Policy Locked"`, `"Missing Materials"`) |
| `labor/farming.system.ts` + `labor/pasture.system.ts` | ~15 failure paths (no seeds, not arable, not mature, no feed, breeding blocked/cooldown/juvenile, yield depleted/cooldown) | Mix of `addMessage` only and **completely silent** `success: false`! | `reportActorActionBlocked` (`"No Seeds"`, `"Not Mature"`, `"Not Arable"`, `"Yield Cooldown"`, `"Breeding Blocked"`) |
| `construction.system.ts` | ~6 blocked paths (cannot mine, missing tool, missing floor support, missing materials) | `addMessage` only or silent | `reportActorActionBlocked` (`"Need Tool"`, `"No Support"`, `"Missing Materials"`) |
| `corpse.system.ts`, `disguise.system.ts`, `light_emitter.system.ts` | ~9 blocked paths (no harvestable corpse, depleted corpse, cannot disguise, cannot ignite / no fuel) | `addMessage` only or silent | `reportActorActionBlocked` (`"No Corpse"`, `"Depleted"`, `"No Fuel"`, `"Cannot Ignite"`) |
| `rulesets/dnd35e/magic/resurrection_resolver.ts` | ~10 failure paths (no archived soul, ineligible/expired, missing corpse, unwilling soul, speak-with-dead cooldown) | `addMessage` only | `reportActorActionBlocked` (`"Soul Ineligible"`, `"Soul Unwilling"`, `"No Corpse"`) |
| `apply.system.ts:928` & `gameplay_input.ts:58` | Out-of-budget activation (`apply.system.ts:928`) & smart-interact out-of-reach (`gameplay_input.ts:58`) | `addMessage` only | `reportActorActionBlocked` (`"No Action"`, `"Out of Reach"`) |

#### E. Diegetic vs. Raw Numerical Inspector Leaks Outside `debugModeEnabled` (Task 224.2)
Per `POST_M200_FIVE_PILLARS_RESEARCH.md` Decision #11 (*"Diegetic Morality, Secrets & Hooks — Strictly diegetic for the player; explicit Standing/Secrets/Hooks inspector panel available in Debug / Developer Overlay only"*):

| File & Lines | Raw Numeric / Internal Leak Currently Exposed When `debugModeEnabled === false` | Severity |
| --- | --- | --- |
| `src/rendering/inspect_tooltip.ts:274–288` | Raw `Stress: 42` and raw personality facet scores `Traits: altruism (85), greed (20)`! | **HIGH** — direct violation of diegetic rule |
| `src/rendering/inspect_tooltip.ts:290` | Uses `if (state.uiMode === UIMode.Debug)` instead of `getDebugModeEnabled()` — broken condition (never triggers while inspecting in `UIMode.Game`!) | **HIGH** — dead debug gate |
| `src/rendering/inspect_tooltip.ts:299–308` | Raw `Patience: 3/5`, `Annoyed (12 turns remaining)`, `Grateful (8 turns remaining)` (note: `tests/ui/inspect_reach_verbmenu.test.ts:100` asserts `label === 'Patience'` exists — can display diegetic tier like `Patient` / `Terse` / `Impatient` normally, and append `(3/5)` only in Debug Mode!) | **MEDIUM** |
| `src/rendering/inspect_tooltip.ts:310–323` | Raw internal `Knowledge: secret_murder_duke` keys AND raw mood integer `Mood: Cheerful (78)` | **HIGH** |
| `src/rendering/inspect_tooltip.ts:340–348, 366` | Raw `Low Needs: hunger 25%` and raw internal `Task: haul_resource (14,22)` | **MEDIUM** |
| `src/rendering/ui/modals/HomesteadModal.tsx:145` | Raw `Loyalty 62 • INT 12 • Bed Mult x1.15` in Resident Command Authority badge | **MEDIUM** — should show diegetic authority tier + reason normally, raw numbers in Debug Mode (or confirm with user!) |
| `src/rendering/ui/modals/NemesisDossierModal.tsx:157,214–215,239` | Raw `PIS: 45`, `Stress 60/100`, `(+15 Stress)` | **MEDIUM** — should show diegetic stress/prominence labels normally, raw `PIS`/`Stress` in Debug Mode (confirm with user!) |
| `src/rendering/ui/modals/FactionsModal.tsx:82` | `Friendly (42)` — shows numeric standing alongside diegetic label | **LOW/DESIGN CALL** — confirm whether Faction numeric standing should be diegetic-only (`Friendly`) or retain `(42)` in non-debug mode |
| `src/rendering/ui/menus/CampaignEndingModal.tsx:129–130` | `Fame 120 · Infamy 15 · Wanted 0 · Faith: Pelor (Favor 40)` | **LOW/DESIGN CALL** — end-of-run legacy scorecard vs strictly diegetic; confirm with user! |

---

## 2. Console Generalization & Anti-Silo Trade-Off Table

| Feature / Silo | Candidate Console Primitive | Why Generalize (Reuse & Mod Leverage) | Why Not / Boundaries (Risks & Exclusions) | Verdict |
| --- | --- | --- | --- | --- |
| VerbMenu display labels & category grouping (`VerbMenuPopover.tsx`) | Tier 1 **Verb Metadata & Category Registry** (`src/constants/verbs.constants.ts`: `VerbCategory`, `VERB_METADATA`, `resolveVerbPresentation(verb, campaign)`) | Replaces flat raw `snake_case` rendering across all 67 built-in verbs AND lets campaign JSON (`socialActions`, `farmingVerbs`, `husbandryVerbs`) supply custom labels/categories cleanly without editing `.ts` files. | Do NOT turn verbs into full command objects or duplicate `CommandRegistry` keybind routing. Pure presentation metadata (`label`, `category`, `order`) only; zero gameplay logic. | **Generalize** as lightweight metadata table + fallback formatter in `verbs.constants.ts`. |
| Modal `Escape` handling (`CampaignEndingModal`, `HomesteadModal`, future modals) | Wire `UIMode.CampaignEnding` into `InputScopeManager` (`campaign_ending` scope) + optional `closeOnEscape` support in `ModalShell` only where needed — OR route cleanly through `InputScopeManager` + `modal_input.ts` | Single canonical keyboard dispatcher (`InputScopeManager`) prevents every modal from reinventing `window.addEventListener('keydown')`, automatically grants `F1` contextual help, and respects `TextInputGuard`. | Avoid adding a duplicate `window` listener inside `ModalShell` that races with `InputScopeManager` (double-close risk). Keep `InputScopeManager` as the single SPOC for `Escape` and `F1`. | **Extend `InputScopeManager` + `modal_input.ts`** (do NOT duplicate listeners in `ModalShell`). |
| Blocked-action floating text + Chronicle feedback across Phases 53–61 | Existing Tier 1 **`reportActorActionBlocked`** SPOC (`src/systems/feedback.system.ts`) | Already exists, zero-PRNG, footprint-centered, deduplicated via `dedupeKey`, and combines `addMessage` + `addAboveActorFloatingText`. Zero new abstractions needed! | Do NOT create per-domain wrapper helpers (`reportSocialBlocked`, `reportFarmingBlocked`) — call `reportActorActionBlocked` directly with concise `headText` + existing `logMessage`. Keep passive AI tick failures quiet unless `isPlayerEntity` (already handled by `shouldEmitAboveActorVfx`, plus explicit player guard where needed for log spam). | **Reuse existing SPOC directly** (`reportActorActionBlocked`). |
| Diegetic descriptor formatting for Tooltip & Modals | Shared Tier 1 **Diegetic Descriptor Helpers** (in `src/rendering/diegetic_descriptors.ts` or extending `inspect_tooltip.ts` + existing `getMoodDescriptor`) | Consolidates stress/patience/mood/needs/authority/standing human-readable bands + `debugModeEnabled` suffixing in one place so `inspect_tooltip.ts`, `HomesteadModal`, `NemesisDossierModal`, and `FactionsModal` never drift. | Do NOT put numeric simulation thresholds into `rendering/` if they already exist in `src/constants/` — import thresholds from `src/constants/` (e.g., `reputation.constants.ts`, `social.constants.ts`). Keep strictly read-only presentation formatting. | **Create small Tier 1 presentation SPOC** (`src/rendering/diegetic_descriptors.ts`). |
| Preset-aware settings migration (`settings.ts`) | Shared **`buildPresetCommandBindings(presetId)`** helper inside `src/core/settings.ts` | Guarantees `initSettings`, `resetCommandBindings`, `applyKeybindPreset`, and `migrateSettingsPayload` all materialize bindings from the active preset (`modern` or `classic_vi`) identically. | Scoped strictly to `settings.ts` + `command_catalog.ts`; no changes to save-game schema. | **Consolidate in `settings.ts`**. |
| Targeting Friendly-Fire indicator in HUD (`TacticalScannerCard`) | Reuse existing `TacticalOverlaySnapshot.cursor.friendlyFireWarning` (already computed by `tactical_snapshot.ts` via `evaluateTargetingModeFriendlyFire`) | Zero duplicate math — `TacticalScannerCard` simply reads the already-projected `friendlyFireWarning` from `uiStore` (or `inspectTooltip`) so both Canvas reticle and HUD card stay 100% synchronized. | Do NOT call `evaluateTargetingModeFriendlyFire` inside a Preact component; project via existing snapshot pipeline (`viewport_snapshot.ts` / `inspect_tooltip.ts`). | **Reuse existing snapshot DTO**. |

---

## 3. Existing Primitives & Fragmentation Audit (SPOC)

| Operation / Concern | Canonical SPOC Owner | Fragmentation / Bypass Found | Consolidation Plan |
| --- | --- | --- | --- |
| Blocked-action floating text + log | `reportActorActionBlocked` (`src/systems/feedback.system.ts`) | **0 calls** in 11 Post-M200 living-world systems (~90+ blocked paths use `addMessage` only or silent `success: false`), plus `apply.system.ts:928` & `gameplay_input.ts:58`. | Route all player-facing blocked/cooldown/insufficient-authority paths through `reportActorActionBlocked`. |
| Keybind command lookup & conflict detection | `commandRegistry` (`src/core/input/command_registry.ts`) + `buildPresetCommandBindings` (`src/core/settings.ts`) | 1) `migrateSettingsPayload` uses `modern` defaults for `classic_vi`; 2) `modal_input.ts` mixes legacy `isAction` and v2 `commandId`; 3) `KeybindMatrix.tsx` Clear button only clears 2 slots; 4) 5 UI files hardcode `[U]`/`[X]`/`[V]`/`Backspace`/`[ ]`. | Route `migrateSettingsPayload` through preset builder, unify `modal_input.ts` on `commandId`, fix Clear loop, and replace hardcoded key labels with `<Keycap />` / `getPrimaryBindingLabel`. |
| Modal keyboard routing (`Escape`, `F1`, quick-picks) | `InputScopeManager` (`src/core/input/input_scope_manager.ts`) + `handleModalKey` (`src/core/input/modal_input.ts`) | `UIMode.CampaignEnding` bypassed by `InputScopeManager` with no local handler; `VerbMenuPopover` auto-focuses search input blocking `1–9` quick-picks. | Add `campaign_ending` scope + `handleModalKey` Escape/Enter handling; stop VerbMenu auto-focus from hijacking bare `1–9` (or bind `1–9` cleanly when search query is empty / focus list first with `/` to search). |
| Tabbed Modal Navigation | `<Tabs />` (`src/rendering/ui/primitives/Tabs.tsx`) | `HomesteadModal.tsx:538–550` renders 5 raw `<Button>` elements instead of `<Tabs />`. | Migrate `HomesteadModal` tab bar to `<Tabs />` for `role="tablist"` + roving arrow keys. |
| Verb collection & presentation | `getValidVerbsForTarget` / `getVerbOptionsForTarget` (`src/systems/apply.system.ts`) + `verbs.constants.ts` | `getVerbOptionsForTarget` filters through static `VERBS` array (dropping custom campaign verbs); `VerbMenuPopover` renders flat raw snake_case IDs. | Preserve dynamic valid verbs from `getValidVerbsForTarget` and group/label via `resolveVerbPresentation` in `verbs.constants.ts`. |
| Debug Mode gating for raw numeric inspectors | `getDebugModeEnabled()` (`src/core/settings.ts`) | `inspect_tooltip.ts:290` checks `state.uiMode === UIMode.Debug` (dead gate) and leaks raw Stress, Personality facets, Mood integer, Knowledge IDs, Patience ratio, Low Needs %, and Task `(x,y)` unconditionally. | Gate all raw numerical social/AI internals behind `getDebugModeEnabled()` via shared diegetic descriptor helper. |
| Friendly-Fire Targeting Warning | `evaluateTargetingModeFriendlyFire` → `tactical_snapshot.ts` + `inspect_tooltip.ts` | Rendered on Canvas (`tactical_overlay.ui.ts`) but absent from `TacticalScannerCard` / `InspectTooltipData`. | Surface `friendlyFireWarning` in `buildInspectTooltip` when `targetingMode.active` so `TacticalScannerCard` renders a synchronized diegetic warning banner automatically. |

---

## 4. Three-Tier & Declarative Purity Check

- **Tier 1 Console (`src/core/input/`, `src/constants/verbs.constants.ts`, `src/systems/`, `src/rendering/`):**
  - Verb metadata registry, preset migration fix, `InputScopeManager` `campaign_ending` scope, `<Tabs />` adoption in `HomesteadModal`, diegetic descriptor formatter, `reportActorActionBlocked` calls, and friendly-fire projection into `InspectTooltipData`.
  - Zero `rulesetId` branches in Tier 1 UI (`console_ui_architecture.test.ts` verified).
- **Tier 2 Cartridge (`src/rendering/ui/cartridges/classic/`, `src/rendering/ui/cartridges/dnd35e/`, `src/rulesets/dnd35e/magic/resurrection_resolver.ts`):**
  - Fix stale Help text in `classic_ui_registration.tsx` (remove false `Backspace` and `[`/`]` hotbar bank claims).
  - Replace hardcoded `[U]` in `dnd35e_ui_registration.tsx:255` with dynamic `formatCommandBinding('dnd35e:level_up')`.
  - Wire `reportActorActionBlocked` into `resurrection_resolver.ts` failure paths.
- **Tier 3 System Content (`public/data/campaigns/*/keybinds.json`):**
  - Clean legacy v1 `keybinds.json` files in `default`, `shroudgarde`, and `dnd35e-crypt` (to `{}` matching `realms-of-shroudgarde`, unless campaign-specific overrides are truly desired) so stock campaigns inherit clean v2 presets cleanly.

### "New Content Mod" Litmus Test
> *"If a campaign author adds a brand-new JSON entry (e.g., a custom husbandry verb `shear_alpaca`, a custom farming verb `tap_maple`, or a custom social action `toast_ale`) tomorrow, would they have to edit a `.ts` file?"*

- **Currently: FAILS!** `getVerbOptionsForTarget` (`apply.system.ts:1256`) iterates only over the static `VERBS` constant, silently discarding any custom campaign verb not listed in `verbs.constants.ts`.
- **After M224:** **PASSES!** `getVerbOptionsForTarget` will include all verbs returned by `getValidVerbsForTarget` (built-in + campaign-defined), and `resolveVerbPresentation(verb, campaign)` will look up campaign `farmingVerbs`/`husbandryVerbs`/`socialActions` display labels first, then `VERB_METADATA`, and finally auto-format unknown snake_case IDs (`shear_alpaca` → `"Shear Alpaca"`) into an appropriate category — zero `.ts` edits required!

---

## 5. Cascading Effects Matrix

| Planned Change | Upstream | Downstream | Lateral |
| --- | --- | --- | --- |
| Fix `migrateSettingsPayload` to backfill from active `keybindPreset` + bump `keybindRevision` for `panel.homestead` (`[o, p]` → `[o]`) | Stored `localStorage` v1/v2 settings payloads; `initSettings`, `applyKeybindPreset` | `CommandRegistry`, `KeybindMatrix`, `HelpModal`, `CommandDockCard` keycaps | `tests/ui/input_scope_keymap.test.ts`, `tests/ui/ux_languages_keybinds.test.tsx`, new `tests/ui/controls_ux_hygiene.test.tsx`, `public/data/campaigns/*/keybinds.json` |
| Preserve dynamic campaign verbs in `getVerbOptionsForTarget` + group/label in `VerbMenuPopover` + fix `1–9` focus | `apply.system.ts`, `verbs.constants.ts`, `modal_input.ts` | `VerbMenuPopover.tsx`, `filterFuzzyVerbOptions`, `scoreFuzzyVerbMatch` | `tests/ui/inspect_reach_verbmenu.test.ts` (must remain 100% compatible with existing `filterFuzzyVerbOptions` signature & assertions!) |
| Wire `UIMode.CampaignEnding` into `InputScopeManager` + `modal_input.ts`; migrate `HomesteadModal` to `<Tabs />` | `input_scope_manager.ts`, `modal_input.ts` | `CampaignEndingModal.tsx`, `HomesteadModal.tsx`, `HelpModal.tsx` (now shows contextual commands for CampaignEnding!) | `tests/ui/controls_ux_hygiene.test.tsx`, `docs/SSOT_CONSOLE.md` |
| Gate raw numerical social/AI fields in `inspect_tooltip.ts` (and optionally `HomesteadModal`/`NemesisDossierModal`/`FactionsModal`) behind `getDebugModeEnabled()` | `settings.ts` (`getDebugModeEnabled`) | `inspect_tooltip.ts` → `TacticalScannerCard.tsx`; `DebugOverlay.tsx` | **CRITICAL:** Check `tests/ui/inspect_reach_verbmenu.test.ts:100` (`label === 'Patience'`) and any tests asserting tooltip strings (`Stress`, `Mood`, `Traits`, `PIS`, `Loyalty`, `Standing`)! |
| Route Phases 53–61 blocked/failure paths through `reportActorActionBlocked` | `social_action_executor.ts`, `religion.system.ts`, `clergy_rites.ts`, `companion_commands.system.ts`, `labor/{farming,pasture,settlement,settlement_policy,workshop}.system.ts`, `construction.system.ts`, `corpse.system.ts`, `disguise.system.ts`, `light_emitter.system.ts`, `resurrection_resolver.ts`, `apply.system.ts`, `gameplay_input.ts` | `GameState.visualEffects` (`anchor: 'above_actor'`), `GameState.messages` (unchanged log text!), Canvas floating-text renderer | Zero RNG impact (`feedback.system.ts` uses monotonic counter only); verify existing message assertions in social/religion/labor/resurrection tests remain intact! |
| Surface `friendlyFireWarning` in `buildInspectTooltip` when `targetingMode.active` | `evaluateTargetingModeFriendlyFire` (`systems/combat/friendly_fire.ts`) | `TacticalScannerCard.tsx` automatically renders warning section | `tests/ui/controls_ux_hygiene.test.tsx`, `tactical_overlay.ui.ts` parity |
| Update `docs/ARCHITECTURE.md` & `docs/SSOT_*.md` | Any new file (e.g., `src/rendering/diegetic_descriptors.ts`) | `docs/ssot/ssot_console.json`, `bun scripts/map-codebase.ts`, `verify.sh` Stage 8 | `docs/MILESTONES.md` (only mark M224 complete after verification) |

---

## 6. Task-Specific Research Considerations *(Self-Extending — Gate 1 Decisions)*

To obey Golden Rule #8 (*"NEVER assume — ASK"*), please confirm your preference on these 5 concrete design calls before Phase 2 Planning:

1. **Scope of Diegetic-Only Gating Across Modals (`debugModeEnabled === false`):**
   - `inspect_tooltip.ts` clearly leaks raw internals (`Stress: 42`, `Traits: altruism (85)`, `Mood: Cheerful (78)`, raw `Knowledge` keys, raw `Low Needs %`, raw `Task (x,y)`), and has a broken `state.uiMode === UIMode.Debug` gate. **Recommendation:** Convert all of those in `inspect_tooltip.ts` to clean diegetic descriptors by default (keeping `Patience` label as e.g. `"Patient"` / `"Wary"` / `"Exasperated"`), and append exact numbers/keys only when `getDebugModeEnabled()` is true.
   - **Open call on 3 Modals:**
     - `HomesteadModal.tsx` (`Loyalty 62 • INT 12 • Bed Mult x1.15`): Keep diegetic authority tier (`Tactical Directive`, `Schedule & Policy`, etc.) + reason in normal play, and gate raw `Loyalty 62` / `Bed Mult x1.15` behind `debugModeEnabled`? *(INT is an RPG stat on character sheets, whereas Loyalty is a hidden social axis.)*
     - `NemesisDossierModal.tsx` (`Stress 60/100`, `PIS 45`, `(+15 Stress)`): Convert Stress & PIS to diegetic descriptors (`Calm`/`Strained`/`Breaking`, `Local Figure`/`Notorious`/`Infamous`) in normal play, showing exact numbers in `debugModeEnabled`?
     - `FactionsModal.tsx` (`Friendly (42)`) & `CampaignEndingModal.tsx` (`Fame 120 · Infamy 15 · Favor 40`): Keep `FactionsModal` diegetic-only (`Friendly` normally, `Friendly (42)` in Debug Mode), while leaving `CampaignEndingModal` as an end-of-run legacy scorecard (or also show diegetic titles on `CampaignEndingModal`)?

2. **`panel.homestead` Keybind (`[o, p]` → `[o]`):**
   - `panel.homestead` currently binds both `O` and `P`. **Recommendation:** Standardize to single-key `O` (with `keybindRevision` migration for untouched stock `[o, p]` bindings so custom user bindings stay intact), freeing `P` and removing the awkward `O/P` dock badge.

3. **`VerbMenuPopover` Focus & `1–9` Quick-Pick Ergonomics:**
   - Currently, auto-focusing the search `<input>` breaks `1–9` numeric selection because `TextInputGuard` treats digits inside `<input>` as search text.
   - **Recommendation:** Focus the verb list container on open (so `1–9`, `ArrowUp`/`ArrowDown`, and `Enter` work immediately as documented in `HelpModal`), and allow pressing `/` (or typing any letter `a–z`) to jump focus into the fuzzy search box cleanly (`Escape` clears search first, then closes the popover).

4. **Legacy v1 Campaign `keybinds.json` Cleanup:**
   - `default`, `shroudgarde`, and `dnd35e-crypt` still have legacy v1 `keybinds.json` files containing old stock bindings (`move_north: ["arrowup", "w", "k", "8"]`, `debug_reveal_map: ["Alt+r"]`), while `realms-of-shroudgarde` uses `{}`.
   - **Recommendation:** Normalize all 4 stock campaigns' `keybinds.json` to `{}` so they cleanly inherit the user's selected v2 preset (`modern` or `classic_vi`) without legacy v1 interference. *(We keep `migrateV1KeybindsToV2` fully intact and tested for third-party/user campaigns.)*

5. **Noisy AI Background Ticks vs. Player-Initiated Blocked Actions:**
   - Several labor/farming/pasture/social functions can be called by both the player and autonomous NPC/resident AI jobs.
   - **Recommendation:** Emit `reportActorActionBlocked` only when the acting entity is the player (or a player-commanded companion via player intent), so autonomous off-screen/ambient resident AI ticks never flood the player's Chronicle or spawn phantom floating text.
