# Campaign Creator Guide & Checklist

This guide provides a step-by-step checklist for building, testing, validating, and sharing custom campaigns for the Roguelike Engine.

---

## 1. Authoring Checklist

Follow this workflow in order to prevent validation errors:

- [ ] **Step 1: Manifest & Ruleset Configuration**
  - Create the folder structure under `public/data/campaigns/<campaign_id>/` (or click **✨ New** in the Campaign Editor).
  - Author `manifest.json` with the campaign ID, name, version, tags, and **`rulesetId`** (`"classic"` for standard roguelike or `"dnd35e"` for D&D 3.5e SRD).
  - Set up starting rules (`rules.json`), color theme (`theme.json`), and XP progression (`advancement.json`). In `rules.json`, configure optional diurnal scheduling via `worldClock` (`secondsPerGlobalTurn`, `startHour`, `hoursPerDay`, `waitTargets`, `phases`), hunger pacing via `hunger.satiationLossPerStandardTurn`, optional colony `materials`/`blueprints`/`craftingRecipes`/`psychology`, and optional Ring 2 `macroWorld` generation (`enabled`, `worldWidth`, `worldHeight`, `historyYears`, `siteCount`, `macroTickIntervalTurns`, `enableWeatherFronts`, `areaSiteBindings`, `civilizedFactionIds`, `authoredSites`). When creating via the Campaign Editor, Tier 2 System Content (archetypes/races, classes, conditions, skills, feats, spells, deities) is hydrated automatically.

- [ ] **Step 2: Base System Definitions**
  - Set up tag classifications in `tag_registry.json`. Any tag used in other files must be registered here.
  - Define custom traits in `trait_registry.json` and status effects in `status.json` (in D&D 3.5e campaigns, canonical mechanical conditions live in Tier 2 `public/data/rulesets/dnd35e/conditions/*.json`).
  - Fill out the faction matrix in `factions.json`. Remember: it must be a complete 2D matrix (all keys must appear as row and column).
  - Configure optional regional laws and contraband enforcement in `law_profiles.json` (`contrabandItemTags`, fines/jail/confiscation; bypass via `black_market` / `role:fence` merchants or `concealed:*` / `suppressedTags`), campaign-specific deity overrides/patrons merged via `deity_registry.ts`, and `keybinds.json` (keep `{}` unless overriding Core Console defaults).

- [ ] **Step 3: Component Blueprints**
  - Create item effects in `effects.json`.
  - Define equippable items, weapons, and tools in `items.json` (including optional `concealed:*` tags, `speciesCompatibilityOverrides`, or husbandry yields).
  - Establish creature profiles, workshops/furniture, and stats in `entities.json` (for D&D 3.5e, link `archetypeId` / `raceId` to Tier 2 `races/*.json`, which also support multi-tile `footprint`, `footprintsBySize`, `isCompletelyFillingSpace`, `stageTableId`, and `defaultHusbandryProfile`; optional colony props support `enablePsychology`, `needs`, and `laborPriorities`).
  - Set up monster behaviors and AI rules in `ai.json`.

- [ ] **Step 4: Map & Encounter Setup**
  - Define visual and physical terrain types in `tiles.json` (including optional multi-Z `isOpenAir` / `verticalLink` / `isClimbable`, sculpting `mineable` / `minedTileId` / `isLoadBearing`, and thermal `burnedTileId` / `ignitionTempC`).
  - Create environmental fields (like fire, water, or `tags: ["smoke"]`) in `fields.json`.
  - Configure procedural room allocation ratios in `encounter_profiles.json`.
  - Fill candidate criteria in `spawn_pools.json`.
  - Outline layout generators (`digger`, `cellular`, `dla`, `static`, `streaming_overworld`), optional multi-Z `staticMap.zLevels`, `streamingConfig`, `macroSiteId`, stair connections (`targetZ` / `placementZ`), `environmentType` (`"outdoors" | "indoors" | "underground"`), optional `ambientIllumination`, and respawn scaling (`respawnEscalationPerCycle`, `maxRespawnEscalation`) in `areas.json`.

- [ ] **Step 5: Interaction, Scripting & Endings**
  - Author verb interactions in `reactions.json` (and optional custom verb presentation labels/categories aligned with `VERB_METADATA`).
  - Set up dialogue trees in `dialogues.json` (incl. `inspect_contraband` or settlement/warrant actions).
  - Write quest branches, goals, and stages in `quests.json`.
  - Set up event triggers in `triggers.json` (and templates in `trigger_templates.json`), plus optional victory/retirement epilogues (`end_conditions.json`) and personal goals (`ambitions.json`).

---

## 2. In-Editor Validation & Help

The Campaign Editor is equipped with real-time Zod schema and cross-reference validation.

- **Validation Status Bar**: Located in the top right of the toolbar (`editor_toolbar.ts`).
  - **Green (✅ OK)**: The campaign is valid and ready to play or export.
  - **Red (❌ X Err, Y Warn)**: Hover over the status text to view a popup list of errors.
- **Fix-It Suggestions**: Many common errors include a green `💡 Fix:` line explaining how to resolve them (e.g. adding a missing key in a registry file or correcting a weight sum).
- **Field Tooltips**: Form inputs derived from Zod schemas feature field descriptions. Hover over input fields to see what the parameters do.

---

## 3. Playtesting & CLI Validation

### Real-Time Playtesting

1. In the editor, click the **▶️ Play Test** button in the toolbar.
2. The editor will validate the campaign. If clean, it saves the state to `sessionStorage` and immediately reloads the game using your custom campaign.
3. Upon dying or exiting the playtest, you are returned to the editor workspace.

### Running CLI Validation

Before distributing, you can run the headless validator runner using Bun:

```bash
# Validate all campaigns under public/data/campaigns
bun scripts/run-validator.ts

# Validate only your specific campaign folder
bun scripts/run-validator.ts --campaign-dir ./public/data/campaigns/my-campaign
```

Ensure that the console reports **✅ PASS** before packaging.

---

## 4. AI-Assisted Campaign Authoring

If you are using LLMs to help co-author campaign content, you can leverage the AI Prompt Kit:

1. **Generate the Kit**: Run `bun run generate:prompt-kit`. This compiles schemas, constants, and the default campaign into the `ai-prompt-kit/` directory — a gitignored, generated artifact that is rebuilt from source rather than edited or committed.
2. **Context Injection**: Feed the generated markdown files (`schema-contract.md`, `cross-reference-map.md`, `generation-rules.md`) to your LLM.
3. **Prompting**: Ask the LLM to generate the JSON files matching your campaign concept. Explain that it must follow the dependency order in `generation-rules.md`.
4. **Validation Loop**: Paste the AI-generated JSONs into your campaign folder, run `bun scripts/run-validator.ts`, and feed any validator errors back to the LLM to fix.

---

## 5. Packaging & Sharing

1. **Export**: In the Campaign Editor toolbar, click **📦 Export ZIP**. This will run deep validation. If successful, it downloads a packaged `<campaign_id>.zip` archive.
2. **Installation**: To install and play, drag-and-drop the ZIP file directly onto the Main Menu screen of the game. The engine extracts the ZIP and stores it in IndexedDB.
3. **Sharing**: Share your campaign ZIP on itch.io or upload the source files to a GitHub repository.
