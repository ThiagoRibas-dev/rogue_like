# Post-M200 Research — Five Pillars (Working Draft, rev. 2)

> Research only. `MILESTONES.md` is **not** touched yet. Codebase facts below come from `src/`, `docs/EMERGENT_SYSTEMS_INTERACTION.md`, `docs/MILESTONES.md`, and the campaign JSONs. Anything I did not verify is marked **(verify)**.

## 0. Core finding

The engine already has most of the *substrate* for a living world: needs/mood, personality, reputation, religion, likes/dislikes/taboos, gossip, nemesis/rivalry, schemes, a Ring-2 macro-world with legends, chunk streaming, labor/colony AI, a world clock with seasons, and companions. What is missing is the **agency layer that ties them together**, and the **end-state and life-cycle layer**:

| Missing | Effect |
|---|---|
| NPC daily routines and goal selection | NPCs only `hunt`/`wander`/`follow`/`labor`, so the world feels static. |
| Relationships beyond hostile/friendly/standing | No romance, household, or bonds. |
| Life cycle (age, birth, death-by-age, heirs) | Nothing persists past one character. |
| Victory/ending framework | The only terminal state is `UIMode.GameOver` on player death (`death.system.ts:139`). |
| Taming/capture/breeding | `'recruit'` exists only as a verb and a nemesis fallback. |
| Farming/animal husbandry | The labor/stockpile/workshop stack exists; no crop or livestock model **(verify)**. |

So pillars 1, 2 and 4 are really one dependency chain: **Pillar 2 (agency) → Pillar 1 (life-sim) → Pillar 4 (world that uses both)**. Pillars 3 and 5 are independent and can interleave.

---

## Pillar 1 — Life-Sim Layer

**Desire (Elin / Animal Crossing / Devil Spire Falls):** a world you can simply live in. Homestead, farm, capture monsters, delve, talk, romance, faction/god standing and "morality", with satisfying end states and failure states.

### Baseline that exists
- `MemoryComponent`: `factionStandings`, `grudges`, `relationshipAxes` (`loyalty`, `fear`, `respect`, `debt`, `resentment`), personality facets/values, thoughts, mood tiers.
- `social.system.ts` (156 lines): talk/social intents. `relationship_thresholds.json` currently holds a single rule (`loyalty <= -50 → change_faction`). That is a ready-made declarative hook for thresholds → consequences.
- `religion.system.ts`: deity favor, taboo, penance, altar prayer. This is already a "morality via gods" backbone.
- `needs.system.ts`, `hunger.system.ts`, `rest.system.ts`, `world_clock.system.ts` (clock + seasonal calendar), `construction.system.ts`, `labor/*` (stockpiles, workshops, designations, job blackboard).
- `ControllerLinkComponent` for companions and summons.
- The D&D 3.5e cartridge already models anatomy, templates, and creature-type families (Rule 18), which is what monster breeding and hybrid offspring would compose from.

### Gaps and design ideas (by tier)
**Tier 1 (Console), generic and ruleset-agnostic**
1. **Relationship graph**: pairwise, directed edges with typed bonds (`friend`, `rival`, `partner`, `kin`, `master/ward`) layered on the existing axes. Bond transitions are driven by declarative threshold tables (extend `relationship_thresholds.json`), not code.
2. **Intimacy and consent model**: per-actor declarative `interestProfile` (orientation, attraction tags, species openness) and an explicit consent/"willing" gate resolved through one SPOC. Scene content is a presentation concern, so the sim records only outcomes (bond change, `conceptionChance` roll, time passes) behind a configurable content level.
3. **Life-cycle component**: `age`, `ageStage` table (declarative per race/creature), `lifespan`, a `Household` entity (members, home area, shared stockpile), and heirs. Creature-type families supply stage tables.
4. **Reproduction SPOC**: eligibility (stage, species compatibility tags, anatomy), conception, gestation, offspring construction via **template composition** (parents' templates/overlays → child `Actor`), per Rule 18. No bespoke "baby" schema.
5. **Taming/capture/bonding**: generalize `ControllerLink` stances with a `bond` strength and `captureMethod` actions (declarative per creature). Monsters join as household or herd members and can enter the relationship and reproduction systems when their data permits.
6. **Ecology and population sim**: two modes behind one interface. *Urban*: settlement population as aggregate demographics in Ring 2 (births, deaths, migration, occupations) that materialize named NPCs on demand. *Wild*: per-biome species populations (predator/prey, carrying capacity, seasonal migration) in Ring 2 with materialization on chunk wake. This extends the existing `macro_world.system.ts`/`legends_simulator.ts`, not a new simulator.
7. **Homestead loop**: farming and husbandry as *labor-system job types* (plant, tend, harvest, milk, shear) driven by season and weather. Fields and soil reuse the cellular/field substrate. Builds on `construction`/`labor`.
8. **Ending framework**: declarative `EndCondition` (victory, defeat, retire, epilogue) evaluated from events and ledger state, plus a legacy summary screen. Extends `GameOver`. Permadeath becomes "continue as heir" when a household exists.
9. **Morality / standing dashboard**: aggregate faction, god, and personal-reputation views over data that already exists.

**Tier 2 (3.5e Cartridge)**: age categories (PHB/DMG aging effects), racial compatibility, gestation/fertility via creature-type data, Handle Animal/Wild Empathy as taming resolvers, alignment-aware morality hooks.
**Tier 3 (JSON)**: stage tables, interest profiles, crop and animal definitions, end conditions, bond thresholds.

### Candidate milestones (proposed numbering)
- 205 Relationship graph + bond thresholds + dashboard
- 206 Life-cycle/aging + Household + heirs
- 207 Intimacy/consent model + courtship verbs (content-level setting)
- 208 Reproduction SPOC + template-composed offspring
- 209 Taming/capture/bonding + monster companions in the social graph
- 210 Homestead: farming/husbandry as labor jobs + seasons
- 211 Ecology: urban demographics + wild population sim in Ring 2
- 212 Ending framework + legacy summary (heir continuation **deferred**, see Decisions)

---

## Pillar 2 — Better, More Composable AI

**Desire:** NPC schedules, friendly fire, wants and needs that affect behavior, composable behaviors.

### Baseline
- `ai.json` profiles are **ordered behavior lists**: `hunt`, `wander`, `flee`, `ranged`, `follow`, `labor`, plus `spell.behavior.ts`. The first behavior that produces an intent wins. There are only 6 profiles.
- `ai.system.ts` (210 lines) intercepts `activeMentalBreak`. `needs.system.ts` yields mood tiers and Inspirations/Mental Breaks. `labor.behavior.ts` (567 lines) is the most agent-like behavior.
- `getFactionRelation` has a 5-step precedence (grudges → standing → mask → matrix). `companion_targeting.ts` handles companion targets.
- Area spells already enumerate allies (`enumerateSpellTargets`, with `judicious` to avoid them) **(verify exact friendly-fire rules for ranged, cleave and breath)**.
- No schedule concept exists anywhere (grep for "schedule" finds only rivalry/terrain timers).

### Gaps and design ideas
1. **Utility/goal layer (Tier 1)**: replace "first match wins" with declarative **considerations** (need pressure, time of day, threat, relationship, personality facet) that score candidate behaviors; keep the ordered list as the degenerate case for backward compatibility. Profiles stay JSON.
2. **Schedules (Tier 1 + Tier 3)**: `ScheduleComponent` mapping world-clock phase/season → `activity` (sleep, work, eat, socialize, worship) bound to *places* (home, workplace, tavern, shrine). Resolved lazily for off-screen NPCs via the existing "analytical sleep catch-up" pattern (M180) so they teleport to the expected place on chunk wake.
3. **Needs → behavior**: map existing need meters (hunger, rest, comfort, shelter, and new social/romantic/entertainment needs) to utility curves. This is the "wants and needs" ask.
4. **Team and friendly-fire rules (SPOC)**: one `resolveFriendlyFire(attacker, area/target)` owning allied-hit policy (never / aoe-only / always), per-ruleset and per-actor via declarative overrides, wired into spells, breath, cleave, thrown, ranged, and projectile.
5. **AI explainability**: a debug inspector showing the chosen behavior, its scores, and the active schedule slot (pairs with Pillar 3).
6. **Social AI hooks**: gossip-aware dialogue, relationship-aware companion commands, mount/rider and herd/flock behaviors.

### Candidate milestones
- 213 Declarative utility-AI profile schema + considerations (backward compatible)
- 214 Schedules + places + lazy catch-up
- 215 Needs/wants-driven behaviors incl. social needs
- 216 Friendly-fire/team policy SPOC
- 217 Herd/flock/pack and mount behaviors; AI inspector

---

## Pillar 3 — Controls and Feedback

> **Decision 8:** the hands-on audit happens **last**, as a hygiene pass after the other pillars. Milestone numbers below are provisional and will be re-sorted.

### Baseline
- `src/core/input/`: `command_catalog`, `command_registry`, `gameplay_input`, `inventory_input`, `modal_input`, `mouse_input`, `shortcut_input`, `input_scope_manager`, `text_input_guard`, `keybind_migration` (about 2.9k lines). M192 delivered 3-tier keybinds, and M200 added above-actor feedback (`feedback.system.ts`).

### Gaps (verify via play-testing; I have not exercised the UI)
- Mouse parity: right-click context menus, click-to-travel with auto-pause, drag-and-drop inventory/hotbar, hover tooltips for every verb.
- Keyboard-only parity: every modal navigable without the mouse, a consistent focus model, discoverable command palette.
- Feedback: event-driven toasts, a log with filtering/folding that never hides critical events, per-action sound cues, and accessibility options (reduced motion, colorblind-safe palettes).
- Prior ask in this thread (M200) established the "plain, unstyled floating text" feedback style, so extend that rather than inventing a new visual language.

### Candidate milestones
- 201 Controls audit + gap matrix (keyboard-only and mouse-only walkthroughs)
- 202 Context actions + command palette
- 203 Mouse affordances (travel, drag/drop, hover)
- 204 Log/feedback overhaul + accessibility options

---

## Pillar 4 — One Unified, Large-Scale Campaign

### Baseline (verified counts)
| Campaign | Ruleset | Areas | Entities | Quests |
|---|---|---|---|---|
| `dnd35e-crypt` | dnd35e | 6 | 30 | 4 |
| `realms-of-shroudgarde` | dnd35e | 75 | 65 | 16 |
| `shroudgarde` | classic | 33 | 42 | 9 |
| `megacampaign` | classic | 32 | 689 | 0 |
| `default` | classic | 8 | 32 | 5 |

Supporting tech: chunk streaming and IndexedDB deltas (M174–175), `worldgen_continent.ts` (398 lines), Ring-2 macro-world + legends + site materialization (M184–186), schemes/nemesis/rivalry, a procedural-quest system, `CAMPAIGN_TOPOLOGIES.md`, a campaign editor with a 3D atlas, and a narrative fuzzer/validator.

### Design ideas
1. **Merge plan**: `realms-of-shroudgarde` (75 areas, 16 quests) becomes the host; `dnd35e-crypt` becomes a dungeon *region* inside it (it is the "Sunless Reliquary"). Only the two dnd35e campaigns merge, as requested. The classic ones stay.
2. **Hybrid world structure**: authored "anchor" regions (towns, set-piece dungeons, homages) connected by procedural overworld stretches and procedural filler dungeons, driven by `worldgen_continent` with authored constraints (seeded biome, road, and site placement).
3. **Content budget per region**: hub, 2–3 dungeons, wilderness POIs, faction presence, quest arcs, a legends seed. A regional template makes this repeatable.
4. **Pacing and difficulty curve**: CR bands per region, a level-gating strategy, and drama-budget tuning (already exists via `pacing.system.ts`).
5. **Depends on Pillars 1–2** for towns that live (schedules, households, population), and on Pillar 5 for the content breadth.

### Candidate milestones
- 218 Unified-campaign design bible (regions, factions, arcs, pacing, homages list)
- 219 Merge scaffolding (manifest/ID namespacing, validator parity, saves)
- 220 Overworld procedural connectors + constraints
- 221 Procedural dungeon kits (themes from ruleset tags)
- 222–2xx Region-by-region authoring (one milestone per region)
- Final: end-to-end playthrough fuzzer + balance pass

---

## Pillar 5 — More D&D 3.5e Content and Rules Fixes

### Baseline
- About 981 ruleset JSON files, the L20 benchmark suite (F.4/F.5), a protocol-key registry, and validator parity. `docs/dnd35e/catalogue/` (currently untracked) lists classes, monsters, spells, and game content, and appears to be an intake list **(verify its coverage versus what is implemented)**.

### Approach
1. **Audit first**: diff the catalogue against implemented JSON, and produce a *prioritized gap list* (classes, prestige classes, spells, monsters, items, feats) plus a *known-bug list* from tests/play-testing.
2. **Ordered by what the unified campaign needs**: monsters and spells per region's CR band, class coverage for playable options, then breadth.
3. **Rules-fix track**: a standing "audit remediation" milestone after each content batch (the pattern used in 195.1/197.8/198.5).

### Candidate milestones
- 223 Catalogue-vs-implementation audit and prioritized backlog
- 224+ Content batches (monsters by CR band, spells, items, classes), each followed by a remediation pass

---

## Cross-cutting concerns

**Proposed ordering** (dependencies in parentheses):
1. ~~Pillar 3 first~~ **Superseded:** Pillar 3 audit now goes last (Decision 8). See *Revised ordering* in Part 2.
2. Pillar 2 (foundation for 1 and 4).
3. Pillar 1 (needs 2).
4. Pillar 5 audit starts immediately and runs as a background track.
5. Pillar 4 design bible alongside 1–2; authoring after 1–2 land.

**Cascading effects (headline only; full matrix per milestone at plan time)**
- Save schema: `Household`, `ScheduleComponent`, `LifeCycle`, bond graph, and population state all need versioned save migration.
- Ring 2 worker: ecology/demographics extend `macro_world.system.ts` payloads and the `legends_simulator`.
- Validator, editor forms, and `run-validator.ts` need new schema coverage for every new JSON file (Rule 15 lateral).
- Performance: schedules and populations must be lazy/aggregate off-screen, because the project already invested in the chunk/SoA hot path (Phase 45).
- Rule 21: no content-ID branching. Species, stages, crops, and end conditions must be data.

**Placement (Rule 16)**: relationship graph, life cycle, household, schedules, utility AI, friendly-fire policy, ending framework, and ecology are Tier 1. 3.5e specifics (aging tables, Handle Animal taming, alignment morality) are Tier 2. Everything else is Tier 3 JSON.

---

---

## Decisions Recorded (from review)

| # | Topic | Decision | Consequence |
|---|---|---|---|
| 1 | Adult content | **Purely simulated, text-only.** | Engine records outcomes (bond change, conception roll, time passage, thoughts). No explicit presentation layer, no content-level toggle needed. |
| 2 | Romance/reproduction eligibility | **Configurable by the Cartridge** (different criteria per rules system). | Console exposes an `eligibility` hook returning allow/deny + reason. 3.5e decides by sapience, creature type, size, attitude, etc. A different Cartridge can use different rules. |
| 3 | Heirs / permadeath | **Deferred.** Not in this round. | Drop heir continuation from the ending framework. Keep `Household` and kin data so it can be added later without schema breaks. |
| 4 | Population fidelity | **Abstract aggregates that individualize on contact.** | Needs a *promotion / demotion* SPOC (see §F). Precedent already exists in `legends_simulator` → `persistentEntities` and `site_materializer`. |
| 5 | Scope | **Enabled per campaign.** Classic campaign(s) get updated to showcase it. | Campaign manifest gets feature flags. Showcase target campaign still to choose (see Round-2 Q1). |
| 6 | Campaign merge | `dnd35e-crypt` → nested region of `realms-of-shroudgarde`. Classic campaigns stay separate. | |
| 7 | Phasing | **Iterate on ideas first.** No phases/milestones yet. | This document is the working design. `MILESTONES.md` stays untouched. |
| 8 | Controls | **Audit last,** as a hygiene pass after everything else. | Pillar 3 moves to the end of the order. |

Note on the baseline sentence you edited ("likes/dislikes/taboos"): `taboosViolated` exists, but only on the **deity piety ledger** (`world_components.types.ts:385`). I found **no** general likes/dislikes component anywhere in `src/` (searched `likes`, `dislikes`, `preferences`). Treat likes/dislikes as new work (see §A.4).

---

# Part 2 — Expanded System Design (Working Draft)

Reference points used: Dwarf Fortress (facets, values, preferences, needs→focus), RimWorld (work priorities, passions, schedules, mood breaks), Elin (resident board, livestock/pasture, farming strain traits, monster capture, eggs/incubation, affinity recruitment), CK3 (opinion modifiers + typed relationship slots), The Sims (separate friendship and romance bars, wants/fears), Stardew/Skyrim/Kenshi (schedule packages, catch-up on load, settlement abstraction), and 3.5e PHB (aging categories, Wild Empathy as Diplomacy, "rear from infancy" domestication).

## The living-world loop

```mermaid
flowchart LR
    Pref["Preferences: likes, dislikes, taboos"] --> Thoughts
    Facets["Facets and values"] --> Thoughts
    Needs["Needs"] --> Util["Utility AI"]
    Sched["Schedule and place"] --> Util
    Util --> Act["Activity: job, social, rest, travel"]
    Act --> Needs
    Act --> Rel["Relationships and opinions"]
    Rel --> Thoughts["Thoughts and mood"]
    Thoughts --> Focus["Focus: work speed and quality"]
    Focus --> Act
    Rel --> Life["Household, reproduction, life cycle"]
    Life --> Pop["Population ledger"]
    Pop --> Sched
    Deeds["Deeds and witnesses"] --> Rel
    Deeds --> Gods["Deity favor and morality"]
    Gods --> Thoughts
```

Everything on the left already exists in some form except **Preferences**, **Schedule**, **Utility AI**, **Life** and **Pop**.

---

## A. Interpersonal Systems

### A.1 What exists today (verified)
- Directed `relationshipAxes` (`loyalty`, `fear`, `respect`, `debt`, `resentment`), `factionStandings`, `grudges`, `facets`, `values`, thoughts/mood, gossip, and `getEffectiveStandingBetween`.
- `social.system.ts` handles only **three verbs** (`intimidate`, `persuade`, `feint`) and their only payoff is a shop **markup** change.
- `relationship_thresholds.json` has **one** rule (`loyalty <= -50` → change faction).
- `social` is already one of the 6 canonical needs (`NEED_SOCIAL_ALLY_RECOVERY`), so being near allies refills it, but there is no *act of socializing*.

> [!WARNING]
> **Likely latent bug (verify):** `social.system.ts` reads `facets['courage']` and `facets['valor']`, but the only facet list I found (`default_personality`) defines `cowardice, cruelty, generosity, greed, loyalty, ambition`. No campaign JSON contains `courage` or `valor`, so NPC resistance is probably always the fallback `50`. Worth fixing as part of making social resolution data-driven.

### A.2 Layered model (each layer is independently useful)
| Layer | Meaning | Source of truth | Notes |
|---|---|---|---|
| 1. Disposition | Per-pair axes (loyalty, fear, respect, debt, resentment) | existing `relationshipAxes` | Add **affection** and **attraction** axes (Sims-style: friendship and romance are *separate* numbers). |
| 2. Opinion ledger | Explainable list of timed modifiers ("+15 shared a meal", "−30 insulted my god") that sum into an opinion | extend `thoughts.system` pattern | CK3-style. Gives the UI a "why do they feel this way" tooltip for free. Modifiers decay on a declared schedule. |
| 3. Bonds | Typed, exclusive-ish relationship slots: `friend`, `rival`, `partner`, `spouse`, `kin`, `mentor/ward`, `master/servant`, `captor/captive` | new Tier 1 `BondComponent` edges | Bonds change AI and unlock actions. Transitions come from **threshold tables in JSON** (grow `relationship_thresholds.json`). |
| 4. Preferences | What each actor likes, dislikes and finds taboo | new `PreferencesComponent` | See A.4. |
| 5. Values clash | Compatibility from `values` + `facets` | existing `values`/`facets` | Used for attraction, friction, and who befriends whom. |
| 6. Social memory | Who knows what about whom | existing gossip + knowledge | Affairs, secrets, betrayals spread as rumors using the pipeline already built. |

### A.3 Social actions as data
Replace the three hardcoded verbs with a **declarative `SocialAction` registry** (Tier 3 JSON, resolved by one Tier 1 SPOC):

```
SocialAction {
  id, verb, requires: { bondAtLeast?, axes?, tags?, location?, privacy?, cooldown },
  skillCheck?: { cartridgeSkillRef, dcFormula },     // Cartridge maps to Diplomacy/Bluff/etc.
  effects: [ axisDelta | opinionModifier | bondTransition | needSatisfy | knowledgeShare | consequence ],
  preferenceHooks: [ giftLiked, topicDisliked ... ],
  patience: cost                                     // reuses DEFAULT_PATIENCE_THRESHOLD idea
}
```
Starter catalogue: chat, compliment, joke, gift, confide, comfort, flirt, date/outing, kiss/embrace, propose, argue, insult, threaten, apologize, mediate, gossip, teach, spar, share meal, pray together, break up, betray.
- Intimacy actions flow through the same registry and the Cartridge-supplied **eligibility hook** (Decision 2). Scenes resolve to outcome records and a text line; nothing else.
- The existing intimidate/persuade/feint become three rows in this registry. The shop markup effect becomes one `effect` type, not the whole system.

### A.4 Preferences: likes, dislikes, taboos
`PreferencesComponent` holds **weighted tag sets**: `likes`, `dislikes`, `taboos`, drawn from the same tag vocabulary as items, creatures, materials, activities, places, weather and deities.
- Generated from **three layers** (DF-style): species/creature type default → culture/faction default → individual roll.
- Consumers: gifts (liked/disliked item), environment (a liked material in their room gives a thought), romance compatibility, labor "passion" (liking an activity), animal care (favourite food), shop behaviour, deity conflict (taboos already feed `religion.system`).
- **Taboos** generalize the existing deity ledger: any actor or culture can hold taboo tags ("eating pork", "touching the dead", "fighting on holy ground"); breaking one raises a thought, an opinion modifier, and a `Deed` (§H).

### A.5 Family, grief, jealousy
- `kin` bonds (parent/child/sibling/spouse) form a small graph used for inheritance, household membership, grief thoughts, protectiveness AI, and incest/consent checks (the latter via the Cartridge eligibility hook).
- Jealousy, heartbreak, grief, pride are **thought catalog entries** (`resolveConfiguredThought`) triggered by bond events, so they flow into mood, focus, and mental breaks without new machinery.

### A.6 Cartridge projection (3.5e)
- The 3.5e **attitude ladder** (hostile → unfriendly → indifferent → friendly → helpful) is a natural *projection* of the Console opinion score. That lets Diplomacy and Wild Empathy operate on a number the Console owns.
- Alignment, deity, race and class hints feed `PreferencesComponent` defaults and attraction/eligibility criteria as **data**.

---

## B. Jobs, Occupations and the Homestead

### B.1 What exists today (verified)
- `LaborKind` is a **closed union** of 6: `mining, chopping, hauling, building, harvesting, crafting`.
- `LaborProfileComponent` priorities, designations (`mine/channel/chop/build/harvest`), stockpiles, a reservation blackboard (40-turn leases), workshops with **bills** (`do_x_times | maintain_stock | forever`), `labor.behavior.ts` (567 lines, includes eating when hungry).
- Recipes are already data-overridable (`campaign.rules.craftingRecipes`) with only one built-in default.

> [!NOTE]
> The closed `LaborKind` union is a Rule 21 smell. New jobs should be a **data registry**, not new union members.

### B.2 Job vs Occupation
- **Job** = atomic task (haul this log, water that plot, milk that cow). Already modelled by the blackboard.
- **Occupation** = a standing, place-bound role (blacksmith, innkeeper, farmer, guard, priest). It supplies *schedule slots*, *workplace*, *job priorities*, *income*, and *social standing*.
- Occupation → Schedule (§C) → Utility AI picks jobs inside the work block. This is how a village runs without the player.

### B.3 Data-driven `JobType` registry (Tier 3)
```
JobType { id, labels, skillRef (Cartridge-mapped), toolTags, workplaceTag, inputs, outputs,
          workUnits, seasonal?, hazards?, passionTags?, mayBeAutomated }
```
Families to cover (beyond today's 6):
| Family | Jobs |
|---|---|
| Food | till, sow, water, tend, harvest, forage, hunt, fish, butcher, cook, brew, preserve |
| Animals | feed, groom, milk, shear, collect eggs, herd, train, breed, slaughter, stable |
| Care | doctor/treat (3.5 Heal), nurse, childcare, cleaning, burial |
| Craft | smith, carpenter, tailor, alchemist, scribe/copy spellbook, enchant (3.5 item-creation feats) |
| Commerce | shopkeep, trade caravan, courier, innkeeper/bartend |
| Order | guard, patrol, tax/judge, scout |
| Spirit/culture | priest/shrine keeper, entertain (Perform), teach/train, research |
| Builder | construct, repair, mine, chop, haul (existing) |

### B.4 Worker model (lessons from RimWorld and DF)
- **Priority grid 1–4** per worker per job type (extends existing priorities; trivial UI to reason about).
- **Passions**: a liked job type gives faster skill growth and a mood bump. These are `PreferencesComponent` tags, so likes and work share one mechanism.
- **Incapable-of / traits**: declarative restrictions (pacifist can't do `guard`).
- **Focus** (DF): unmet psychological needs reduce work speed/quality; well-met needs boost it. Implemented as a numeric `StatModifier` on work rate, per Rule 17, not a boolean.
- **Emergency bumps**: events can raise a job type's priority temporarily (fire, blight, siege). Reuses the trigger/event system.

### B.5 Homestead (player-facing)
- **Resident board**: list of residents with role, assigned jobs, mood, bonds. Recruit by **affinity**, hire with currency, or rescue/capture (Elin).
- **Livestock and pastures**: zones with fertility/food capacity; livestock produce goods; capacity limits matter.
- **Farming**: plots sit on the existing field/terrain substrate; crops have season windows; optional **strain traits** from selective harvesting (Elin) as `StatModifier`-style crop traits.
- **Contracts/wages**: residents can be paid, volunteer out of loyalty, or work under duress; each changes opinion/mood differently.
- Delegation spectrum: the player may do any job themselves; residents fill in by priority.

---

## C. Schedules and Level-of-Detail (LOD) Simulation

Design drawn from Stardew (map-scoped schedules + teleport when unobserved), Skyrim Radiant AI (packages + catch-up on cell load), Kenshi (settlement-level abstraction).

1. **`ScheduleComponent` / `ScheduleTemplate`** (JSON): ordered blocks `[time-range or phase] → activity → place tag`, with per-actor overrides and day-of-week/season/festival variants. Templates are inherited from **Occupation** and personality (night owl, devout).
2. **Places** are tags on areas/rooms/entities (`home`, `workplace`, `tavern`, `shrine`, `market`). Assigned at household/settlement creation.
3. **Three LOD tiers** aligned with what already exists:
   - *Near* (loaded chunk, visible): full AI, real pathfinding.
   - *Loaded but unobserved*: coarse movement, schedule-driven teleports.
   - *Far* (Ring 2): not entities at all. Data in the population ledger (§F). On wake, **catch-up** places each NPC where the schedule says they should be, reusing the M180 "analytical sleep catch-up" idea.
4. **Interrupts**: critical needs, threats, social invitations, quests, and festivals preempt blocks. Utility AI scores interrupt vs. current block.
5. **Calendar events**: festivals, market days, holy days (deity-driven), seasonal work. Reuses `readSeasonalCalendar`.
6. **Player visibility**: NPC schedules should be *discoverable* (ask around, observe) so the player can plan a visit or a heist. This ties directly into knowledge/gossip.

---

## D. Life Cycle, Households and Reproduction

- **Stage tables** (JSON per creature type/race): e.g. `infant → child → adolescent → adult → middle → old → venerable`, each with ability modifiers, capability gates (can work/fight/reproduce), size/appearance overlay, and duration. **3.5e PHB aging categories** (middle/old/venerable ability changes, race age thresholds, max-age roll) supply the *adult-race* data exactly.
- **Children are normal Actors** (Rule 18) with a `juvenile` overlay/template and a stage timer. They grow by stage transitions, never by a separate "child" schema.
- **Household** entity: members, home place, shared stockpile, head, kin edges. Households also hold NPC housing, income and food, so they connect labor, economy and schedule.
- **Reproduction pipeline** (one SPOC): `eligibility (Cartridge hook) → attempt (bond/consent/need) → conception roll → gestation (timer + StatModifier overlay) → birth/egg → offspring built by template composition (parents' templates + species compatibility table) → stage timer`.
- **Eggs/incubation** and **litters** are data on the species (Elin-style), not special cases.
- **Inheritance**: facets/preferences/traits blend parents ± mutation via a declarative rule; Cartridge supplies racial/hybrid rules (e.g. half-elf, half-orc) as data.
- **Domestication RAW**: in 3.5e a wild animal becomes domestic only if *reared from infancy*. That makes breeding and taming one coherent loop: capture a young animal or hatch an egg, rear it, and it becomes domestic. Wild Empathy only shifts attitude (a Diplomacy-style check). Both are Cartridge rules on top of Console bonds.
- **Deferred:** heir/continuation play (Decision 3). `Household` + `kin` data already supports it later.

---

## E. Taming, Capture, Bonding and Companions

- **Capture methods** are Cartridge verbs with declarative preconditions: weaken-then-bind (Elin-style items), charm/Wild Empathy, rearing from infancy, negotiation for sapient creatures. Output is a **bond** with a role.
- **Roles**: companion, mount, livestock, guard, laborer, pet. A role selects the AI profile, stance defaults, needs, and job eligibility.
- **Care needs** per species: food type (from `PreferencesComponent`), space, social, rest. Neglect lowers bond and mood; good care raises it.
- **Bond strength** controls obedience, combat willingness and, where eligible, romance/reproduction. It generalizes the existing `ControllerLink` stance and command model rather than replacing it.
- **Sapience/consent** is a tag the Cartridge reads. Opt-in eligibility is therefore a data choice per rules system, as decided.

---

## F. Population Simulation (Abstract → Individual)

- **Urban ledger**: per settlement, counts by `(race/species × life stage × occupation × faction)` plus resources (food, wealth, housing). Ticks in Ring 2: births, deaths (age, hunger, violence), migration, occupation shifts, wages/prices.
- **Wild ledger**: per biome/region, counts by species and stage with carrying capacity, predator/prey coupling, seasonal migration, and player-driven pressure (overhunting).
- **Promotion (abstract → entity)**: when the player enters a settlement, meets a wanderer, or an event targets someone, a SPOC *draws* a named individual from a cohort using a **deterministic seed** (settlement + cohort + index), applies schedule/catch-up, and records the entity ID as `persistent`. Once promoted, that person is tracked individually (relationships, memories, scars).
- **Demotion (entity → abstract)**: when the area unloads and the person is low-significance, fold them back into a cohort with a small stored delta (name, bonds worth keeping, scars, debts), so the world remembers them if they are drawn again.
- **Consistency rules**: a death of a promoted entity decrements its cohort; births from promoted couples increment it; promoted individuals are *excluded* from random draws.
- **Precedent in repo**: `legends_simulator` already converts surviving figures into `persistentEntities`, and `site_materializer` materializes sites on chunk wake. The new work is the *cohort ledger* and the generic promote/demote SPOC.
- **Ecological coupling**: scarcity and surplus feed prices, raids, migration, and quests (hunger, bounty on predators), connecting to schemes and macro events already in Ring 2.

---

## G. Goals, Success and Failure States

- **Aspirations** (Sims wants, DF dreams): each actor has 1–3 *aspirations* derived from `values` and `facets` ("master craftsman", "wealthy", "beloved"). Fulfilling them gives thoughts; failing them gives stress.
- **Player ambition**: the player picks (or earns) an *ambition*; it becomes the spine of a declarative **end-condition** set (victory, defeat, retirement, "settled down"), evaluated from the ledger/events.
- **Success has gradients**: homestead prosperity, population happiness, faction standing, legend score. A retirement summary reads these. It is a snapshot, not a continuation (heirs deferred).
- **Failure has gradients too**: starvation, collapse, exile, ruin, not just HP 0.

---

## H. Deeds, Morality and Standing

- Generalize `reputation.system` (crimes + witnesses + standing) into a **Deed** system: any action carries semantic tags (`act:theft`, `act:kindness`, `act:desecration`), witnesses evaluate them against their **values, taboos and deity**, and the outcome is opinion modifiers, faction ripple, and deity favor deltas.
- "Morality" becomes the aggregate of deed history *as seen by different observers* (per faction, god, and individual), not a single global alignment number. The 3.5e Cartridge can additionally project it onto alignment shifts and paladin/cleric rules.
- Reuses: witness LoS code, `recordDeityFavorDelta`, `recordTabooViolation`, gossip propagation.

---

## I. Cross-Cutting Architecture Notes

**Console (Tier 1) additions**: `PreferencesComponent`, `BondComponent`/opinion ledger, `ScheduleComponent`, `LifeCycleComponent`, `Household`, cohort/population ledger, `SocialAction` + `JobType` + `StageTable` + `EndCondition` registries, eligibility hooks, promote/demote SPOC, Deed evaluator, utility-AI scorer.
**Cartridge (Tier 2, 3.5e)**: attitude ladder, aging categories, creature-type compatibility, Handle Animal/Wild Empathy, skill mapping for jobs and social checks, alignment projection.
**Content (Tier 3)**: everything else as JSON.

**Existing SPOCs to extend rather than fork (Rule 23)**: `processSocialIntent`, `reputation.system` witnesses, `needs.system`, `labor.behavior`/blackboard, `gossip`/`knowledge`, `legends_simulator`/`site_materializer`, `world_clock`/`readSeasonalCalendar`, `ControllerLink` stances.

**Rule 21 watch-list**: closed `LaborKind` union; `facets['courage'|'valor']` literals in `social.system.ts`; `DEFAULT_CRAFTING_RECIPES` built-in. All should become data-driven as part of this work.

**Performance guardrails**: schedules and populations are *lazy and aggregate by default*; only near-player actors run full AI. Per-pair relationship data should be sparse (only store pairs that have interacted).

**Save/migration**: new components and ledgers need a versioned migration, and the editor/validator need schemas for every new registry (Rule 15 lateral).

---

## Revised ordering (draft, not milestones)

1. **Data-driven registries and shared substrate** (jobs, preferences, social actions, stage tables) and fixing the Rule 21 smells.
2. **Utility AI + schedules + LOD catch-up** (agency).
3. **Relationships (layers 1–3), opinion ledger, social actions, deeds/morality.**
4. **Homestead: jobs, farming, livestock, resident board.**
5. **Life cycle, households, reproduction, taming/bonding.**
6. **Population ledger + promote/demote, ecology.**
7. **Goals, ambitions, end conditions.**
8. **Unified 3.5e campaign** (design bible can start early; authoring after 2–6).
9. **3.5e content/rules audit** as a continuous background track.
10. **Controls and feedback audit** as the final hygiene pass (Decision 8).

---

## Round-2 Open Questions

1. **Classic showcase campaign**: which classic campaign should demonstrate the life-sim features — `default` (Many Worlds Rogues, 8 areas), `shroudgarde` (33 areas, 9 quests), or `megacampaign` (32 areas, 689 entities, 0 quests)?
2. **Opinion model**: one directed opinion number plus a ledger of explainable modifiers (CK3-style), or keep only the existing five axes and derive opinion from them?
3. **Romance model**: separate *friendship* and *romance* numbers (Sims-style) so someone can be a close friend with no attraction, or a single affinity track?
4. **Player agency over residents**: RimWorld-style direct control (assign every job) vs. Elin-style delegation (priorities and zones) vs. both?
5. **Needs breadth**: keep the 6 canonical needs and add only `intimacy`/`purpose`/`entertainment` as data, or let each species/culture define its own need set entirely in JSON?
6. **Schedule granularity**: hourly blocks tied to the world clock phases, or coarser phase-based blocks (dawn/day/dusk/night) first?
7. **Reproduction pacing**: real gestation measured in world days (needs time-skip/camping to matter), or a compressed "game-time" scale?
8. **Hybrid offspring**: allow cross-species offspring when the Cartridge's compatibility table says yes, or only same-species at first?
9. **Population scale**: rough target for the unified campaign (e.g. dozens of settlements, thousands of abstract inhabitants)? This sets cohort granularity.
10. **Morality display**: do you want an explicit "standing" screen per faction/god/individual, or only felt through NPC reactions and dialogue?

## Next step
Tell me which of these you want to settle or dig into further (I can go deeper on any section, e.g. the SocialAction schema, schedule/LOD data model, or the population ledger). `MILESTONES.md` stays untouched until you say to write it.
