# Milestone 224 Implementation Plan — Final Controls, Keybind & Diegetic UX Coherence Audit (Phase 62)

*Phase 2 Implementation Plan (`AGENTS.md` §1) built from confirmed Phase 1 Research (`./docs/research_notes.md`) and Gate 1 User decisions. **Awaiting explicit User approval at Gate 2 before modifying any codebase files.***

---

## 1. Re-Evaluated Console Generalizations, Reuse Contracts & Explicit Non-Goals

| Primitive / Extension | File Location | Reuse Contract | Explicit Non-Goals | Still Valid at Code Level? |
| --- | --- | --- | --- | --- |
| **Verb Presentation & Category Registry** (`VerbCategory`, `VerbPresentation`, `VERB_METADATA`, `resolveVerbPresentation`) | `src/constants/verbs.constants.ts` | Single source of truth for verb `label`, `category`, and display `order` across all 67 built-in verbs plus open campaign-defined verbs (`farmingVerbs`, `husbandryVerbs`, `socialActions`, custom yield verbs). Automatically title-cases unknown snake_case verbs (`shear_alpaca` → `"Shear Alpaca"`). | Pure presentation metadata only — NO reach checks, NO action costs, NO execution dispatch, NO `CommandRegistry` duplication. | **Yes.** Keeps `VerbMenuPopover` thin and makes custom campaign verbs pass the "New Content Mod" Litmus Test. |
| **Diegetic Descriptor Formatter** (`diegetic_descriptors.ts`) | `src/rendering/diegetic_descriptors.ts` | Tier 1 read-only formatting SPOC converting hidden social/psychology/morality numbers into diegetic prose bands (`formatDiegeticStress`, `formatDiegeticMood`, `formatDiegeticPatience`, `formatDiegeticFacetTrait`, `formatDiegeticNeed`, `formatDiegeticLoyalty`, `formatDiegeticProminence`, `formatDiegeticStanding`, `formatDiegeticReputationTier`, `formatDiegeticFavor`), appending raw numeric parentheticals **strictly** when `debugMode === true`. | Does NOT own simulation thresholds — imports canonical thresholds from `src/constants/` (`reputation.constants.ts`, `social.constants.ts`, `psychology.constants.ts`, `command_authority.constants.ts`). Never mutates state. | **Yes.** Eliminates drift across `inspect_tooltip.ts`, `HomesteadModal`, `NemesisDossierModal`, `FactionsModal`, and `CampaignEndingModal`. |
| **Preset-Aware Keybind Materialization & Revision Upgrade** | `src/core/settings.ts`, `src/core/input/keybind_migration.ts` | `migrateSettingsPayload` materializes `baseV2` from `presetId` (`modern` or `classic_vi`) instead of assuming `DEFAULT_SETTINGS.commandBindings` (`modern`), and upgrades untouched pre-M224 `panel.homestead` (`[o, p]` → `[o]`) at `CURRENT_KEYBIND_REVISION = 4`. | Does NOT touch save-game schemas or break existing v1→v2 migration for user/third-party campaigns. | **Yes.** Directly eliminates the empirically proven `classic_vi` collision regression. |
| **CampaignEnding Input Scope & Modal Unification** | `src/core/input/input_scope_manager.ts`, `src/core/input/modal_input.ts` | Routes `UIMode.CampaignEnding` through `InputScopeManager` (`active_modal` / `campaign_ending` scope) for `F1` help and `Escape` close/continue without duplicating `window` listeners in `ModalShell`. Unifies `MODAL_BINDINGS` on `commandId`. | Does NOT add a second `window.addEventListener('keydown')` inside `ModalShell.tsx` (prevents double-close races). | **Yes.** Single keyboard SPOC across all modals. |
| **Player-Facing Blocked-Action Feedback** (`reportActorActionBlocked`) | Existing `src/systems/feedback.system.ts` | Reused directly across Phases 53–61 living-world systems with `isPlayerOrPlayerCompanion` guard so autonomous ambient resident AI ticks never emit spam. | No per-domain wrapper helpers (`reportSocialBlocked`, etc.). Zero `ROT.RNG` calls. | **Yes.** Pure reuse of existing Tier 1 SPOC. |
| **Friendly-Fire Targeting Indicator in HUD** | Existing `evaluateTargetingModeFriendlyFire` → `src/rendering/inspect_tooltip.ts` → `TacticalScannerCard.tsx` | `buildInspectTooltip` projects active targeting friendly-fire warning (amber/crimson) into `InspectTooltipData.sections` so `TacticalScannerCard` mirrors the Canvas overlay automatically. | Zero duplicate friendly-fire math in Preact components. | **Yes.** Reuses existing tactical/combat SPOC. |

---

## 2. SPOC & Reuse Table (Step 1 Scheduled First)

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| --- | --- | --- | --- |
| Diegetic social/morality/psychology labels + debug numeric suffix | **Create** `src/rendering/diegetic_descriptors.ts` (Step 1) | `inspect_tooltip.ts`, `HomesteadModal.tsx`, `NemesisDossierModal.tsx`, `FactionsModal.tsx`, `CampaignEndingModal.tsx` | Prevents 5 UI files from hardcoding raw `Stress 60/100`, `Loyalty 62`, `PIS 45`, `Friendly (42)`, `Fame 120` leaks or inventing inconsistent tier strings. |
| Verb labels, categories & dynamic verb inclusion | **Extend** `src/constants/verbs.constants.ts` + `getVerbOptionsForTarget` in `src/systems/apply.system.ts` (Step 1) | `VerbMenuPopover.tsx`, `apply.system.ts`, `modal_input.ts` | Evicts raw `snake_case` verb display and fixes static `VERBS`-only filtering that dropped custom campaign verbs. |
| Preset-aware keybind migration & binding formatting | **Extend** `src/core/settings.ts` & `src/core/input/keybind_migration.ts` (Step 2) | `initSettings`, `migrateSettingsPayload`, `KeybindMatrix.tsx`, `TacticalScannerCard.tsx`, `HelpModal.tsx`, `dnd35e_ui_registration.tsx`, `classic_ui_registration.tsx` | Evicts `modern`-only backfill bug for `classic_vi`, hardcoded `[U]`/`[X]`/`[V]` strings, and false `Backspace`/`[` `]` help claims. |
| Modal Escape / Shortcut / Tab Navigation | **Extend** `src/core/input/input_scope_manager.ts` & `src/core/input/modal_input.ts`; **Reuse** `<Tabs />` (`src/rendering/ui/primitives/Tabs.tsx`) (Step 3) | `CampaignEndingModal.tsx`, `HomesteadModal.tsx`, `VerbMenuPopover.tsx`, all `MODAL_BINDINGS` | Evicts legacy `isAction` bypasses in `modal_input.ts`, dead `Escape` on `CampaignEnding`, raw `<Button>` tab bar in `HomesteadModal`, and `VerbMenu` search-focus hijack of `1–9`. |
| Player-facing blocked-action above-head text + Chronicle log | **Reuse** `reportActorActionBlocked` (`src/systems/feedback.system.ts`) + tiny `isPlayerControlledActor` helper check (Step 4) | `social_action_executor.ts`, `religion.system.ts`, `clergy_rites.ts`, `companion_commands.system.ts`, `labor/{farming,pasture,settlement,settlement_policy,workshop}.system.ts`, `construction.system.ts`, `corpse.system.ts`, `disguise.system.ts`, `light_emitter.system.ts`, `resurrection_resolver.ts`, `apply.system.ts`, `gameplay_input.ts` | Eliminates ~90+ silent or log-only blocked-action paths across Phases 53–61 without causing AI background tick spam. |
| Targeting friendly-fire HUD projection | **Reuse** `evaluateTargetingModeFriendlyFire` inside `src/rendering/inspect_tooltip.ts` (Step 3) | `TacticalScannerCard.tsx` (via `InspectTooltipData`) | Keeps HUD card and Canvas `tactical_overlay.ui.ts` 100% synchronized from a single friendly-fire resolver. |

**Old-Brain Eviction Map:**
- `inspect_tooltip.ts:290`: Evict broken `state.uiMode === UIMode.Debug` check → replace with `getDebugModeEnabled()`.
- `modal_input.ts:50–61`: Evict legacy `shortcut: ActionType` dual-path on `MODAL_BINDINGS` → unify all modal toggles on v2 `commandId` (`panel.factions`, `panel.quests`, `panel.investigation`, `panel.dossier`, `panel.ledger`, `panel.automap`, `panel.homestead`, `panel.legends`, `panel.debug`).
- `HomesteadModal.tsx:714–741`: Evict raw `<Button>` tab strip → replace with `<Tabs />` primitive.
- `public/data/campaigns/{default,shroudgarde,dnd35e-crypt}/keybinds.json`: Evict legacy v1 boilerplate overrides → normalize to `{}` matching `realms-of-shroudgarde/keybinds.json`.

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / Mechanism | Passes "New Content Mod" Litmus Test? |
| --- | --- | --- | --- |
| VerbMenu display labels & grouping | Hardcoding `if (verb === 'harvest_crop') return 'Harvest Crop'` inside `VerbMenuPopover.tsx` | `VERB_METADATA: Record<KnownVerb, VerbPresentation>` in `src/constants/verbs.constants.ts` + `resolveVerbPresentation(verb, campaign)` checking `campaign.farmingVerbs`, `campaign.husbandryVerbs`, `campaign.socialActions` first, then `VERB_METADATA`, then automatic title-case fallback (`'world'`/`'other'`). | **YES** — any brand-new campaign JSON verb appears in `VerbMenu`, gets its JSON display label (or auto-formatted label), and executes cleanly with zero `.ts` edits. |
| Diegetic reputation/stress/mood/loyalty bands | Inline magic numbers (`if (stress > 80) ...`) scattered across 5 TSX/TS views | Pure `diegetic_descriptors.ts` reading canonical constants from `src/constants/*` (`reputation.constants.ts`, `command_authority.constants.ts`, etc.) and `getDebugModeEnabled()`. | **YES** — campaign threshold rules (`friendlyStandingThreshold`, `hostileStandingThreshold`, etc.) are passed in or read from `state.campaign.rules`. |
| Keybind badges in UI & Cartridges | Hardcoding `[U]`, `[X]`, `[V]`, `Alt+R` in strings | `<Keycap commandId="..." />` in TSX and `formatPrimaryCommandBinding(commandId)` in Cartridge/HUD text builders. | **YES** — works for `modern`, `classic_vi`, and any user or campaign custom keybinding. |
| Hot-loop Zod Discipline | Calling `.parse()` inside `buildInspectTooltip` or `VerbMenuPopover` | Zero Zod `.parse()` calls in any rendering, input, or feedback path. All data read from already-validated `CampaignData` / ECS components. | **YES** |

---

## 4. Cascading Effects & Dependency Verification

- **Downward Dependency Check (`lint:arch`):**
  - `src/constants/verbs.constants.ts` depends ONLY on types (or zero imports; `resolveVerbPresentation` takes an optional minimal structural interface `{ readonly farmingVerbs?: Readonly<Record<string, { readonly label?: string | undefined }>>; readonly husbandryVerbs?: ...; readonly socialActions?: ... }` so `constants/` never imports `types/campaign.types.ts` — zero upward dependency!).
  - `src/rendering/diegetic_descriptors.ts` sits in `src/rendering/` and imports ONLY from `src/constants/` and `src/types/` (downward-clean!).
  - `src/rendering/inspect_tooltip.ts` imports `evaluateTargetingModeFriendlyFire` from `src/systems/combat/friendly_fire.ts` — wait: let's verify `lint:arch` allows `rendering -> systems`! Yes! `src/rendering/viewport_snapshot.ts:13` and `src/rendering/tactical_snapshot.ts:11` ALREADY import `evaluateTargetingModeFriendlyFire` from `../systems/combat/friendly_fire.ts`, and `inspect_tooltip.ts` already imports from `../systems/`.
  - `src/core/input/modal_input.ts` calling `continueAfterCampaignEnding` / `returnToMainMenu`? **CHECK `lint:arch`!** `src/core/input/` is in `core/` — let's avoid importing `systems/ending/` or `rendering/` into `core/input/` if `lint:arch` restricts `core -> systems`! Instead, for `UIMode.CampaignEnding`, we can either register a lightweight `CampaignEndingHook` on `InputScopeManager` (just like `HelpOverlayHook`, `SystemDialogHook`, `HudFocusHook`, and `EditorInputHook`!) wired by `CampaignEndingModal` on mount/unmount! That is **100% consistent** with `InputScopeManager`'s existing hook pattern and guarantees zero `lint:arch` violations!
- **Existing Test Impacts Identified:**
  - `tests/ui/ux_languages_keybinds.test.tsx:544`: Currently asserts `expect(upgraded.keybindRevision).toBe(3);` → update to `expect(upgraded.keybindRevision).toBe(4);` (or import `CURRENT_KEYBIND_REVISION`) and assert `panel.homestead` migrates `[o, p]` → `[o]`.
  - `tests/ui/inspect_reach_verbmenu.test.ts:100`: Asserts `patienceTooltip.sections.some((s) => s.type === 'stat' && s.label === 'Patience')` → preserved (`label: 'Patience'`, diegetic `value: 'Wary'` in normal mode, `'Wary (3/5)'` in debug mode).
  - `tests/ui/inspect_reach_verbmenu.test.ts:273–294`: Tests `filterFuzzyVerbOptions` & `scoreFuzzyVerbMatch` → preserve exported function signatures and exact ranking semantics while also matching against display labels!
- **SSOT & Docs Parity:**
  - Add `src/rendering/diegetic_descriptors.ts` to `docs/ssot/ssot_console.json`, regenerate `docs/SSOT_*.md` via `bun scripts/map-codebase.ts`, update `docs/ARCHITECTURE.md` (Input/Diegetic UX section), and check `bun scripts/validate-audit-catalogue.ts` (zero drift).

---

## 5. Step-by-Step Implementation Plan (Concrete Interfaces & Diffs)

### Step 1 — Tier 1 SPOC Foundations: Verb Metadata Registry & Diegetic Descriptor Formatter

#### 1A. `src/constants/verbs.constants.ts`
Extend `verbs.constants.ts` with canonical categories, presentation metadata for all 67 `KnownVerb`s, and campaign-aware lookup:
```ts
export type VerbCategory =
  | 'combat'
  | 'social'
  | 'companion'
  | 'worship'
  | 'world'
  | 'farming_husbandry'
  | 'craft_labor'
  | 'skills';

export interface VerbPresentation {
  readonly verb: Verb;
  readonly label: string;
  readonly category: VerbCategory;
  readonly order: number;
}

export const VERB_CATEGORY_LABELS: Readonly<Record<VerbCategory, string>> = {
  combat: 'Combat & Tactics',
  social: 'Social & Trade',
  companion: 'Companion Orders',
  worship: 'Worship & Faith',
  world: 'World & Items',
  farming_husbandry: 'Farming & Husbandry',
  craft_labor: 'Craft & Construction',
  skills: 'Skills & Fieldcraft'
};

export const VERB_CATEGORY_ORDER: ReadonlyArray<VerbCategory> = [
  'combat',
  'social',
  'companion',
  'worship',
  'world',
  'farming_husbandry',
  'craft_labor',
  'skills'
];

export const VERB_METADATA: Readonly<Record<KnownVerb, Omit<VerbPresentation, 'verb'>>> = {
  // All 67 KnownVerbs explicitly mapped with clean human labels & categories
  attack: { label: 'Attack', category: 'combat', order: 10 },
  charge: { label: 'Charge', category: 'combat', order: 12 },
  // ...
  harvest_crop: { label: 'Harvest Crop', category: 'farming_husbandry', order: 55 },
  collect_egg: { label: 'Collect Eggs', category: 'farming_husbandry', order: 65 },
  // ...
};

export interface VerbLabelLookupSources {
  readonly farmingVerbs?: Readonly<Record<string, { readonly label?: string | undefined }>> | undefined;
  readonly husbandryVerbs?: Readonly<Record<string, { readonly label?: string | undefined }>> | undefined;
  readonly socialActions?: Readonly<Record<string, { readonly label?: string | undefined; readonly name?: string | undefined }>> | undefined;
}

export function formatFallbackVerbLabel(verb: string): string {
  return verb
    .split('_')
    .filter((p) => p.length > 0)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ');
}

export function resolveVerbPresentation(verb: Verb, sources?: VerbLabelLookupSources): VerbPresentation { /* ... */ }
```

#### 1B. `src/systems/apply.system.ts` (`getVerbOptionsForTarget`, lines 1249–1257)
Preserve dynamic campaign/ruleset verbs returned by `getValidVerbsForTarget`:
```ts
export function getVerbOptionsForTarget(
  state: GameState,
  sourceEntityId: EntityId,
  target: ApplyIntentTarget
): VerbOption[] {
  const validList = getValidVerbsForTarget(state, sourceEntityId, target);
  const validVerbs = new Set<Verb>(validList);
  const options: VerbOption[] = VERBS.map((verb) => ({ verb, valid: validVerbs.has(verb) }));
  const builtInSet = new Set<string>(VERBS);
  for (const dynamicVerb of validList) {
    if (!builtInSet.has(dynamicVerb)) {
      options.push({ verb: dynamicVerb, valid: true });
    }
  }
  return options;
}
```

#### 1C. `src/rendering/diegetic_descriptors.ts` (New File)
Create a cohesive Tier 1 diegetic formatting helper module:
```ts
export function formatDiegeticStress(stress: number, debugMode: boolean): { readonly label: string; readonly color: string }
export function formatDiegeticMood(moodTier: string, moodScore: number, debugMode: boolean): { readonly label: string; readonly color: string }
export function formatDiegeticPatience(remaining: number, threshold: number, debugMode: boolean): string
export function formatDiegeticDurationState(kind: 'annoyed' | 'grateful', turns: number, debugMode: boolean): string
export function formatDiegeticFacetTrait(facetKey: string, value: number, debugMode: boolean): string
export function formatDiegeticLowNeed(needKey: string, currentPct: number, debugMode: boolean): string
export function formatDiegeticTask(jobKind: string, x: number, y: number, debugMode: boolean): string
export function formatDiegeticLoyalty(loyalty: number, debugMode: boolean): string
export function formatDiegeticBedQuality(bedMult: number, debugMode: boolean): string
export function formatDiegeticProminence(pis: number, debugMode: boolean): string
export function formatDiegeticFactionStanding(
  standing: number,
  friendlyThreshold: number,
  hostileThreshold: number,
  debugMode: boolean
): { readonly label: string; readonly tone: 'success' | 'info' | 'neutral' | 'warning' | 'danger' }
export function formatDiegeticFameTier(fame: number, debugMode: boolean): string
export function formatDiegeticInfamyTier(infamy: number, debugMode: boolean): string
export function formatDiegeticWantedTier(wanted: number, debugMode: boolean): string
export function formatDiegeticDivineFavor(favor: number, debugMode: boolean): string
```

---

### Step 2 — Keybind Presets, Migration, Revision 4 (`panel.homestead` → `O`), KeybindMatrix & Copy Hygiene

1. **`src/core/input/command_catalog.ts`:**
   - Change `panel.homestead.defaultBindings` from `[{ key: 'o' }, { key: 'p' }]` to `[{ key: 'o' }]`.
   - Verify all `CONSOLE_COMMANDS` + `EDITOR_COMMANDS` have valid `tier` (`primary | secondary | tertiary`).
2. **`src/rendering/ui/hud_dock.ui.ts:155`:**
   - Update `panel.homestead` `fallbackBadge` from `'O/P'` to `'O'`.
3. **`src/core/settings.ts` & `src/core/input/keybind_migration.ts`:**
   - Export `CURRENT_KEYBIND_REVISION = 4` (from `settings.ts`).
   - Fix `migrateSettingsPayload` (`src/core/settings.ts:194–215`):
     ```ts
     const presetId: KeybindPresetId =
       raw['keybindPreset'] === 'classic_vi' ? 'classic_vi' : (defaults.keybindPreset ?? 'modern');
     const defaultPresetId: KeybindPresetId = defaults.keybindPreset ?? 'modern';
     const baseV2 =
       presetId === defaultPresetId && defaults.commandBindings
         ? defaults.commandBindings
         : createInitialCommandBindings(presetId);
     ```
   - Add Revision 4 lossless upgrade in `upgradePrePhase50CommandBindings` (or `upgradeCommandBindingsForRevision(bindings, rawRev, presetId)`):
     - If `rawRev < 3`: run existing Phase 50 upgrades.
     - If `rawRev < 4`: if `panel.homestead` matches legacy stock `[{ key: 'o' }, { key: 'p' }]`, upgrade to `[{ key: 'o' }]` (preserving any custom user binding!).
   - Add convenience helper `formatPrimaryCommandBinding(commandId: string, fallback: string): string` (or reuse `commandRegistry.formatPrimaryBinding`) so cartridge/HUD builders never hardcode keycaps.
4. **`src/rendering/ui/menus/KeybindMatrix.tsx`:**
   - Add `{ id: 'editor', label: 'Editor' }` to `CATEGORY_OPTIONS`.
   - Fix Clear button (`lines 250–253`): loop while `chords.length > 0` (or add `clearAllCommandSlots(cmd.id)` in `settings.ts`) so 3-chord commands clear completely in one click.
5. **Fix stale/hardcoded keycap copy:**
   - `src/rendering/ui/cartridges/classic/classic_ui_registration.tsx:134,150`: Remove false `Backspace` RTwP toggle and false `[`/`]` hotbar-bank claims; accurately state `[`/`]` peeks Z-levels and top-bar Chronos Strip toggles Turn-Based / RTwP.
   - `src/rendering/ui/cartridges/dnd35e/dnd35e_ui_registration.tsx:255`: Replace hardcoded `[U]` with live binding for `'dnd35e:level_up'` (`Shift+U` in `classic_vi`, `U` in `modern`, or user custom rebind).
   - `src/rendering/ui/hud/TacticalScannerCard.tsx:48`: Replace hardcoded `[X]` and `[V]` with live `<Keycap commandId="action.inspect" fallbackLabel="X" />` and `<Keycap commandId="action.verb_menu" fallbackLabel="V" />`.
   - `src/rendering/ui/modals/HelpModal.tsx:328`: Render live bindings for `debug.reveal_map`, `debug.god_mode`, `debug.spawn_entity`, `panel.debug` instead of hardcoded `(Alt+R, Alt+G, Alt+E, Alt+\`)`.
6. **Stock campaign `keybinds.json` normalization:**
   - Set `public/data/campaigns/{default,shroudgarde,dnd35e-crypt}/keybinds.json` to `{}` (matching `realms-of-shroudgarde/keybinds.json`).

---

### Step 3 — Unified VerbMenu Grouping & Focus, Modal Input Scope Hygiene, `<Tabs />` in Homestead & Friendly-Fire HUD Mirror

1. **`src/rendering/ui/hud/VerbMenuPopover.tsx`:**
   - Group filtered valid verbs by `VerbCategory` (in `VERB_CATEGORY_ORDER`) with semantic category headers (`VERB_CATEGORY_LABELS`), showing human-readable labels from `resolveVerbPresentation(option.verb, state.campaign)` AND `1–9` `<Keycap />` badges on the first 9 flat visible items!
   - Enhance `filterFuzzyVerbOptions(options, query, lookupSources?)` (preserving backward-compatible 2-arg call signature for existing tests!) so fuzzy search matches **both** human display label (`"Harvest Crop"`) and raw verb ID (`"harvest_crop"`), ranking by `Math.max(scoreLabel, scoreId)`.
   - **Focus & `1–9` Fix:** On open, focus the popover list container (`listContainerRef`) instead of `searchInputRef` so bare `1–9`, `ArrowUp`/`ArrowDown`, and `Enter` work immediately! Handle `/` or printable letter (`a–z`) on the list container to focus `searchInputRef` (and seed the typed character cleanly); handle `Escape` in `searchInputRef` to clear non-empty query first and return focus to list, or close the menu when query is empty!
   - Replace hardcoded `Cancel [Esc]` with `Cancel ` + `<Keycap commandId="system.escape_or_pause" fallbackLabel="Esc" />`.
   - Ensure `modal_input.ts#handleVerbMenuKey` uses the exact same visible verb ordering as `VerbMenuPopover` (or let `VerbMenuPopover` handle `1–9` when focused while `handleVerbMenuKey` handles fallback when popover is unmounted in headless unit tests — both sorted via the same `orderVerbOptionsForDisplay(options, campaign)` helper!).
2. **`src/core/input/input_scope_manager.ts` & `src/core/input/modal_input.ts`:**
   - Unify all `MODAL_BINDINGS` in `modal_input.ts` to use `commandId` (`panel.factions`, `panel.quests`, `panel.investigation`, `panel.dossier`, `panel.ledger`, `panel.automap`, `panel.homestead`, `panel.legends`, `panel.debug`) so `classic_vi` and custom v2 rebinds always close their modal cleanly.
   - Add `CampaignEndingHook` (`{ readonly onEscape: () => void; readonly onConfirmPrimary?: () => void }`) to `InputScopeManager` (matching `HelpOverlayHook` / `SystemDialogHook`), wire `UIMode.CampaignEnding` in `getActiveScopes` → `['active_modal']` (so `F1` Contextual Help shows active modal controls!), and dispatch `Escape` to `campaignEndingHook.onEscape()`!
   - Register/unregister `campaignEndingHook` inside `CampaignEndingModal.tsx` (`useEffect`) so pressing `Escape` continues (if `canContinueCurrentCharacter`) or returns to Main Menu cleanly.
3. **`src/rendering/ui/modals/HomesteadModal.tsx`:**
   - Replace the 5 raw `<Button>` tab triggers (lines 714–741) with the shared accessible `<Tabs />` primitive (`src/rendering/ui/primitives/Tabs.tsx`), giving `role="tablist"` and roving `ArrowLeft`/`ArrowRight`/`Home`/`End` keyboard navigation.
4. **Targeting Friendly-Fire Indicator in `TacticalScannerCard`:**
   - In `src/rendering/inspect_tooltip.ts` (`buildInspectTooltip`): when `state.targetingMode?.active` is true, invoke `evaluateTargetingModeFriendlyFire(state, playerId, ...)` (using the exact same parameters as `tactical_snapshot.ts:306–356`!) and insert a prominent diegetic warning section (amber/crimson color) right after the header (`⚠ Friendly Fire: ...`), so `TacticalScannerCard` displays it live alongside the Canvas bracket & `!` glyphs!

---

### Step 4 — Diegetic-Only Gating Across Inspect Tooltip & All 4 Modals (`debugModeEnabled`)

Using `src/rendering/diegetic_descriptors.ts` and `getDebugModeEnabled()`:
1. **`src/rendering/inspect_tooltip.ts`:**
   - Replace dead `state.uiMode === UIMode.Debug` (line 290) with `const debugMode = getDebugModeEnabled();`.
   - `Stress`: diegetic label (`Strained`, `Frayed`, `Breaking`, etc.) — raw number only when `debugMode`.
   - `Traits` (personality facets): diegetic descriptors (`Altruistic`, `Greedy`, `Cautious`, etc.) — raw `(85)` only when `debugMode`.
   - `Patience`: keep `label: 'Patience'` (preserves `inspect_reach_verbmenu.test.ts:100`!) with diegetic `value` (`Patient` / `Wary` / `Short-tempered` / `Out of Patience`), appending `(remaining/threshold)` only when `debugMode`.
   - `Annoyed` / `Grateful`: diegetic (`Appears annoyed`, `Feels grateful`) — exact `(${turns} turns remaining)` only when `debugMode`.
   - `Knowledge` raw keys (`secret_murder_duke`): **gate completely behind `debugMode`** (secrets/knowledge keys are internal debug inspector data; players see discovered evidence via the Investigation Board!).
   - `Mood`: diegetic tier label (`Happy`, `Content`, `Stressed`, etc.) — raw `(${memory.mood})` only when `debugMode`.
   - `Low Needs`: diegetic severity (`Hungry`, `Starving`, `Exhausted`) — raw `${m.current}%` only when `debugMode`.
   - `Task`: diegetic activity (`Working: Hauling` / `Tending Crops`) — raw `(${x},${y})` coordinates only when `debugMode`.
2. **`src/rendering/ui/modals/HomesteadModal.tsx` (line 145):**
   - Subscribe to `settingsVersion` via `useUiSelector((s) => s.settingsVersion)`.
   - Replace raw `Loyalty ${auth.loyalty} • INT ${auth.intScore} • Bed Mult x${bedMult.toFixed(2)}` with diegetic `${auth.reason} • ${formatDiegeticLoyalty(auth.loyalty, debugMode)} • ${formatDiegeticBedQuality(bedMult, debugMode)}` (appending `• INT ${auth.intScore}` / raw numbers when `debugMode` is true).
3. **`src/rendering/ui/modals/NemesisDossierModal.tsx` (lines 157, 214–215, 239):**
   - Subscribe to `settingsVersion`.
   - Replace raw `PIS: ${pis}` → `formatDiegeticProminence(pis, debugMode)`.
   - Replace raw `Stress ${stress}/${MAX_STRESS}` → `formatDiegeticStress(stress, debugMode).label`.
   - Replace raw `(+${t.stressDelta} Stress)` in Recent Thoughts → omit delta suffix unless `debugMode` is true.
4. **`src/rendering/ui/modals/FactionsModal.tsx` (line 82):**
   - Subscribe to `settingsVersion`.
   - Replace `${relationText} (${standing})` → `formatDiegeticFactionStanding(standing, friendlyThreshold, hostileThreshold, debugMode)` (shows `Friendly` normally, `Friendly (42)` in Debug Mode).
5. **`src/rendering/ui/menus/CampaignEndingModal.tsx` (lines 128–131):**
   - Subscribe to `settingsVersion`.
   - Replace raw `Fame ${summary.fame} · Infamy ${summary.infamy} · Wanted ${summary.wanted} · Faith: ${summary.deityName} (Favor ${summary.deityFavor})` with diegetic reputation/notoriety/bounty/devotion bands (`formatDiegeticFameTier`, `formatDiegeticInfamyTier`, `formatDiegeticWantedTier`, `formatDiegeticDivineFavor`), appending raw numbers only when `debugMode` is true!

---

### Step 5 — Player-Facing Blocked-Action Above-Actor Feedback (`reportActorActionBlocked`) Rollout

Use a clean helper pattern (reusing existing `isPlayerEntity` + `ControllerLinkComponent` check, or gating at the call site via `isPlayerEntity(state, actorId)`) so autonomous resident AI background ticks stay quiet while every player-initiated blocked/cooldown/insufficient-authority/refusal/failed-taming/failed-resurrection action emits **both** Chronicle message and above-actor floating text (`reportActorActionBlocked`):

| System File | Specific Blocked / Failure Paths Wired | Compact `headText` Examples |
| --- | --- | --- |
| `src/systems/social/social_action_executor.ts` | Cooldown, patience depleted, language barrier, bond required, no known secret, no usable hook, no gift/food, romance exclusivity, wild empathy / rear wild beast blocked or refused | `"On Cooldown"`, `"No Patience"`, `"No Gift"`, `"No Leverage"`, `"Cannot Tame"`, `"Refused"` |
| `src/systems/religion.system.ts` & `src/systems/religion/clergy_rites.ts` & `src/systems/apply.system.ts:622` | No altar/shrine, no offering in pack, cannot offer item, unknown patron, taboo/rejected offering, prayer cooldown, divine wrath, insufficient clergy authority / penance unmet, usurp forbidden | `"No Altar"`, `"No Offering"`, `"Taboo Offering"`, `"Prayer Cooldown"`, `"No Authority"` |
| `src/systems/companion_commands.system.ts` | Refuses order (insufficient `CommandGranularityTier`), no active companions, no hostile target, gambit editing blocked, invalid target for stance/attack | `"Order Refused"`, `"No Companions"`, `"No Target"`, `"Gambits Locked"` |
| `src/systems/labor/settlement.system.ts` & `settlement_policy.system.ts` & `workshop.system.ts` | Unknown/locked policy, insufficient settlement rank/authority, cannot assign occupation/hobby/bed, missing workshop materials/bill | `"Rank Too Low"`, `"No Authority"`, `"Missing Materials"` |
| `src/systems/labor/farming.system.ts` & `src/systems/labor/pasture.system.ts` | Not arable, no seeds, already planted, not mature, no weeds, no feed, breeding blocked/cooldown/juvenile, yield depleted/cooldown | `"Not Arable"`, `"No Seeds"`, `"Not Mature"`, `"No Feed"`, `"Yield Cooldown"`, `"Breeding Blocked"` |
| `src/systems/construction.system.ts` | Cannot mine, missing tool tag, unknown blueprint, no floor support, missing materials | `"Cannot Mine"`, `"Need Tool"`, `"No Support"`, `"Missing Materials"` |
| `src/systems/corpse.system.ts`, `disguise.system.ts`, `light_emitter.system.ts` | No harvestable corpse, corpse depleted, disguise blocked, cannot ignite / no fuel / already lit | `"No Corpse"`, `"Depleted"`, `"No Fuel"`, `"Cannot Ignite"` |
| `src/rulesets/dnd35e/magic/resurrection_resolver.ts` | No archived soul, soul ineligible/expired, missing corpse, unwilling soul, speak-with-dead cooldown | `"Soul Ineligible"`, `"Soul Unwilling"`, `"No Corpse"` |
| `src/systems/apply.system.ts:928` & `src/core/input/gameplay_input.ts:58` | Activation action-budget exhausted (`apply.system.ts:928`) & smart-interact out-of-reach (`gameplay_input.ts:58`) | `"No Action"`, `"Out of Reach"` |

*(Invariant: Every existing `logMessage` text string is preserved verbatim inside `reportActorActionBlocked(..., { headText, logMessage })` so zero existing log assertions break!)*

---

### Step 6 — Authentic Live-Pipeline Test Suite (`tests/ui/controls_ux_hygiene.test.tsx`), Docs & 8-Stage Verification

1. **Create `tests/ui/controls_ux_hygiene.test.tsx`:**
   - **Real live-pipeline tests** (loading real `default`, `dnd35e-crypt`, `realms-of-shroudgarde` campaigns via `loadCampaignFromDisk` + `buildGameState`, real `registerClassicUIAdapter` / `registerDnD35eUIAdapter`, real `InputScopeManager`, real `processApplyIntent` / `executeSocialAction` / `prayAtAltarOrShrine` / `issueCompanionOrder` / `sowCrop` / `resolveResurrectionSpell`):
     1. **Keybind & Preset Zero-Collision Matrix:** Verifies 0 conflicts across all 4 `(classic | dnd35e) × (modern | classic_vi)` matrices, every command carries a valid `tier`, `panel.homestead` defaults to `[O]` and migrates legacy `[O, P]` losslessly at revision 4, `migrateSettingsPayload` preserves `classic_vi` bindings when backfilling missing slots (no `d`/`j`/`b` collision!), stock campaign `keybinds.json` files are clean `{}` without v1 overrides, and `KeybindMatrix` Clear wipes 3-chord commands completely.
     2. **VerbMenu Grouping, Custom Campaign Verb Preservation & `1–9` Focus:** Spawns a target with a custom campaign verb (`shear_alpaca` / custom farming/husbandry verb) and verifies `getVerbOptionsForTarget` preserves it, `VerbMenuPopover` renders grouped category headers + human-readable labels + `1–9` keycaps, and `handleVerbMenuKey` / focus routing dispatches `1–9` cleanly.
     3. **Modal Accessibility & Friendly-Fire HUD Parity:** Verifies `UIMode.CampaignEnding` has active `InputScopeManager` scope (`F1` contextual help + `Escape` triggers `onClose`), `HomesteadModal` renders `role="tablist"` via `<Tabs />`, `TacticalScannerCard` renders dynamic `<Keycap />` labels + active friendly-fire warning when `targetingMode.active` covers an ally, and `classic_ui_registration` / `dnd35e_ui_registration` have zero stale `Backspace` / `[ ]` / hardcoded `[U]` copy.
     4. **Strict Diegetic Gating (`debugModeEnabled` Off vs On):** Verifies `buildInspectTooltip`, `HomesteadModal`, `NemesisDossierModal`, `FactionsModal`, and `CampaignEndingModal` expose **zero** raw Stress, Personality facet numbers, Mood integers, raw Knowledge IDs, Patience ratios, Low Needs %, Task `(x,y)`, Loyalty, PIS, Faction numeric standing, or Fame/Infamy/Favor integers when `debugModeEnabled === false`, and expose all of them immediately when `setDebugModeEnabled(true)`.
     5. **Blocked-Action Above-Actor Feedback Across Living-World Systems:** Exercises real player-initiated blocked actions across Social (cooldown/no gift), Worship (no altar/no offering), Companion Command (order refused / no companions), Farming/Husbandry (no seeds / yield cooldown), Construction (missing tool), Resurrection (no archived soul), and verifies each produces both Chronicle log entry AND `visualEffects` entry with `anchor: 'above_actor'` (with zero PRNG drift), while an autonomous non-player resident AI failure does NOT spawn player floating text.
2. **Update existing test:** `tests/ui/ux_languages_keybinds.test.tsx:544` (`keybindRevision` `3` → `4` + assert `panel.homestead` migration).
3. **Update SSOT & Docs:**
   - Update `docs/ssot/ssot_console.json` (register `src/rendering/diegetic_descriptors.ts`), run `bun scripts/map-codebase.ts` to regenerate `docs/SSOT_*.md`.
   - Update `docs/ARCHITECTURE.md` (document Diegetic UX & Verb Metadata Presentation Registry).
   - Refresh audit catalogue fingerprints if any tracked file changes (`bun scripts/validate-audit-catalogue.ts`).
   - Run full 8-stage `./verify.sh` (`tsc`, `format`, `lint`, `lint:arch`, `lint:deadcode`, `bun test`, `build`, `scripts/run-validator.ts`).
   - Mark Milestone 224 complete in `docs/MILESTONES.md` only after all 8 stages pass with 0 errors.

---

## 6. Task-Specific Planning Considerations *(Self-Extending)*

1. **Ordering Consistency Between `VerbMenuPopover` (`1–9` Badges) and `handleVerbMenuKey` (`1–9` Execution):**
   - *Trap:* If `VerbMenuPopover` sorts/groups verbs by `VERB_CATEGORY_ORDER` while `state.verbMenu.availableVerbs` remains in raw `VERBS` order, pressing `2` would execute a different verb than badge `[2]`!
   - *Resolution:* Sort `availableVerbs` (and `verbOptions`) through the single canonical `sortVerbsForDisplay(verbs, state.campaign)` helper at `VerbMenu` open time (in `gameplay_input.ts` / `apply.system.ts`) AND in `VerbMenuPopover` when rendering — guaranteeing badge `[N]` and key `N` always match 1-to-1!
2. **`KeybindMatrix` 3-Chord Clear Without Losing Preset Reset:**
   - *Trap:* Calling `clearCommandSlot(id, 0)` in a loop inside a Preact click handler using stale `chords` length works only if `settings.ts` mutates synchronously; better to add a clean `clearCommandBindings(commandId: string): void` export in `src/core/settings.ts` that sets `commandBindings[commandId] = []`, persists, and emits settings change once (single re-render instead of 3!).
3. **`CampaignEndingModal` `Escape` Behavior on Defeat vs Victory:**
   - *Trap:* On a fatal defeat ending (`canContinueCurrentCharacter === false`), blindly closing `UIMode.CampaignEnding` to `UIMode.Game` would leave the player staring at a dead protagonist!
   - *Resolution:* `CampaignEndingModal` already computes `onClose = summary.canContinueCurrentCharacter ? handleContinueCurrentCharacter : handleReturnMainMenu`. Routing `InputScopeManager`'s `campaignEndingHook.onEscape` to that exact `onClose` callback guarantees Victory/Retire continues cleanly and Defeat returns safely to Main Menu.
4. **Silent `success: false` Farming/Pasture/Companion Paths Called by Autonomous Resident AI:**
   - *Trap:* Resident labor AI calls `sowCrop`, `harvestCrop`, `tendPasture`, `collectAnimalYield`, and `attemptBreeding` during background ticks. Calling `reportActorActionBlocked` unconditionally would spam the player's Chronicle when an NPC farmer waits for a crop to mature!
   - *Resolution:* Guard every `reportActorActionBlocked` in dual-use systems (farming, pasture, construction, settlement, social, corpse, disguise, light) with `isPlayerEntity(state, actorId)` (or player-issued companion intent check). Autonomous AI callers still receive clean `{ state, success: false }` with zero log/VFX noise.
5. **Preserving `tests/ui/inspect_reach_verbmenu.test.ts` & `tests/social/deed_reactions_fame_crime.test.tsx` Compatibility:**
   - *Trap:* Changing `Patience` label or `filterFuzzyVerbOptions` signature could silently break existing M166 / M208 tests.
   - *Resolution:* Keep `label: 'Patience'` in `inspect_tooltip.ts` (making only its *value* diegetic in non-debug mode), keep `filterFuzzyVerbOptions(options, query, lookupSources?)` backward-compatible with 2 arguments, and double-check both test suites early during Phase 3.
