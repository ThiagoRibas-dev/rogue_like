# Post-M200 Research — Five Pillars (Finalized Reference, rev. 5)

> **Status:** Research complete and synced to `docs/MILESTONES.md` (**Phases 53–59, Milestones 201–215**). Part 1–2 capture the initial five-pillar design & Round-1 decisions; Part 3 (`§J`–`§N`) records verified codebase findings from `src/`, `public/data/`, and `docs/dnd35e/`; Part 4 (`§O`–`§S`) records comparative external game/mod research, the settlement unification matrix, and all 13 locked Round-2 architectural decisions; Part 5 (`§T`) specifies the Composable Procedural Dialogue & Universal NPC Interaction Engine.

## 0. Core finding

The engine already has most of the *substrate* for a living world: needs/mood, personality, reputation, religion, deity taboos, gossip, nemesis/rivalry, schemes, a Ring-2 macro-world with legends, chunk streaming, labor/colony AI, a world clock with seasons, and companions. What is missing is the **agency layer that ties them together**, and the **end-state and life-cycle layer**:

| Missing | Effect |
|---|---|
| NPC daily routines and goal selection | NPCs only `hunt`/`wander`/`follow`/`labor` (scored linearly by `weightModifiers`), so the world feels static. |
| Relationships beyond player-centric axes | `MemoryComponent.relationshipAxes` has no target `EntityId` (player-only); no NPC↔NPC bonds, romance, or households. |
| Life cycle (age, birth, death-by-age, heirs) | Nothing persists past one character. |
| Victory/ending framework | The only terminal state is `UIMode.GameOver` on player death (`death.system.ts:139`). |
| Taming/capture/breeding | `'recruit'` exists only as a verb and a nemesis fallback. |
| Farming/animal husbandry | **Verified absent:** labor/stockpile/workshop stack exists, but zero crop, soil-plot, or livestock primitives exist in `src/` or `public/data/`. |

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
- `ai.json` profiles are **facet-weighted behavior lists** (`hunt`, `wander`, `flee`, `ranged`, `follow`, `labor`, plus `spell.behavior.ts`). **Verified correction (`ai.system.ts:96-112`):** `ai.system.ts` already computes `score = (behaviors.length - index) * 1000 + sum(facets[k] * mult)` from `weightModifiers` and sorts descending before trying each candidate in order. There are 6 default profiles.
- `ai.system.ts` (211 lines) intercepts `confused`, `activeMentalBreak`, acoustic investigation, and `labor`. `needs.system.ts` yields mood tiers and Inspirations/Mental Breaks. `labor.behavior.ts` (568 lines) is the most agent-like behavior.
- `getFactionRelation` has a 5-step precedence (grudges → standing → mask → matrix). `companion_targeting.ts` handles companion targets.
- **Verified friendly-fire fragmentation (see §J.2 & §L.4):** Area spells hit allies unless `judicious` (`target_category_filter.ts:133-150`); breath weapons *never* hit allies (`breath_weapon_resolver.ts:359` hardcodes `isHostile`); Cleave filters `isHostile` (`combat_exchange_phases.ts:206`); wand zaps (`zap.system.ts:140`) and thrown projectiles (`projectile.system.ts:118`) *always* hit allies; `ranged.behavior.ts` has zero line-of-fire ally guard.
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
- **Verified counts:** **1,013** ruleset JSON files under `public/data/rulesets/dnd35e/` (31 classes, 33 conditions, 15 creature types, 22 domains, 150 feats, 255 items, 10 maneuvers, 16 psionic powers, 91 races/monsters, 51 skills, 1 skill trick, 4 soulmelds, 294 spells, 20 subtypes, 16 templates), plus the L20 benchmark suite (F.4/F.5), protocol-key registry, and validator parity.
- **Verified intake reference:** `docs/dnd35e/corpus/catalogue/` does **not** exist in this repo; the authoritative intake corpus is `docs/dnd35e/corpus/compendium/` (**11** core classes, **975** monsters across `under_1`/`cr_1`..`cr_57`/`template`, **4,617** spells) alongside ~120 SRD mechanics specs in `docs/dnd35e/corpus/rules/` (see §J.5).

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
> **Verified latent bug (broader than first thought — see §J.1):** `social.system.ts:76-78` reads `facets['courage']` and `facets['valor']`, and `thoughts.system.ts:182,191-192,224` reads `facets['aggression']`, `facets['diligence']`, `facets['patience']`, `facets['bravery']`, and `facets['resilience']`. Across all campaigns (`default`, `dnd35e-crypt`; `realms-of-shroudgarde` is `{}`), `personality_generation.json` only defines `cowardice, cruelty, generosity, greed, loyalty, ambition`. As a result, social resistance is always fallback `50`, and `inspired_valor`, `inspired_craft`, and `resilience` mood dampening never trigger. Additionally, `social.system.ts:58-59` hardcodes `'fearsome'`/`'charismatic'` trait IDs (Rule 21), and `MemoryComponent.relationshipAxes` is a flat player-only map with no target `EntityId` key.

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

## Dependency Ordering & Milestone Mapping (`docs/MILESTONES.md` Phases 53–59)

1. **Phase 53 (`M201–M203`) — Data-driven registries, Utility AI, Schedules/LOD & Friendly-Fire SPOC (`§J`, `§L`, `§O`–`§S`):** Fix `Rule #21` & `Rule #23` tech debt (facet drift, dual thought pipelines, open `job_types.json`, `NeedDefinition` JSON), implement backward-compatible `UtilityConsideration` curves, hourly/N-hour `ScheduleComponent` + calendar overrides + Ring-1/2/3 LOD catch-up, and the Friendly-Fire / Line-of-Fire SPOC.
2. **Phase 54 (`M204–M206`) — Sparse Social Graph, 4-Quadrant Romance/Intimacy, Composable Procedural Dialogue (`§T`) & Diegetic Deeds (`§K`, `§O.3`–`§O.6`, `§S.2 #1`):** Pairwise `SocialGraphComponent` + `OpinionModifier` ledger, `executeSocialAction` SPOC, Stage 1/2 Composable Procedural Dialogue & Universal NPC Interaction Engine (`§T`), multi-dimensional `ExclusivityClause[]`, `rules.lifeSim` tone profile, and `evaluateWitnessedDeed` + Secrets/Hooks.
3. **Phase 55 (`M207–M208`) — Unified Homestead & Settlement Spine, Elin Policies, Farming/Livestock & Tiered Command Authority (`§L.3`, `§O.1`–`§O.2`, `§R`, `§S.2 #2`):** Homestead + settlement `MacroSiteRecord` + `ColonySimulationState` unification, Hearthstone policies, `fertilityCap`, `SoilPlotComponent` crops, livestock pastures, and the 5-tier *Digimon World* / 3.5e Leadership `CommandGranularityTier` hierarchy.
4. **Phase 56 (`M209–M210`) — Life Cycle, Custom Fertility/Crossbreeding Matrices, Taming & Households (`§K.2`–`§K.3`, `§M.3`, `§S.2 #3`):** `LifeCycleComponent` aging, Cartridge fertility/gestation hooks, weighted multi-outcome `species_compatibility.json`, multi-stage taming/bonding, and `HouseholdRecord` inheritance + *Succession Mode*.
5. **Phase 57 (`M211–M212`) — Declarative Settlement Profiles, Ring-2 Cohort Demography, Promote/Demote SPOC & Ambition/Ending Framework (`§M.1`–`§M.2`, `§S.2 #4`):** DMG-style `settlement_profiles.json`, `PopulationCohortRecord` Ring-2 demographic loop, `promoteCohortMemberToEntity` / `demoteEntityToCohort` SPOC, `AmbitionComponent`, and `EndConditionRegistry` + Chronicle epilogue.
6. **Phase 58 (`M213–M214`) — Unified Flagship 3.5e Campaign (*Chronicles of Shroudgarde*) & Tier-1 SRD Content Wave (`§J.5`):** Multi-region open-world campaign binding all 4 modes (*Classic, Lone Wolf, Colony, Arena*) onto one persistent world state, plus Tier-1 SRD monster/spell/feat expansion.
7. **Phase 59 (`M215`) — Final Controls, Keybind & Diegetic UI Feedback Hygiene Audit (`Decision 8`, `§S.1 #11`):** End-to-end keybind, modal navigation, and diegetic-vs-debug feedback verification.

---

# Part 3 — Verified Codebase Audit & Deep-Dive Architectural Blueprints

> Grounded directly in `src/` and `public/data/`. Designed to satisfy `AGENTS.md` Rules #9 (pushback), #15 (3-axis cascading effects), #16 (Three-Tier Placement), #17 (`StatModifier` vs `RuleOverride`), #18 (Universal Actor Symmetry), #19 (4-Layer Effect Providers + `sourcePath`), #21 (Zero Content-ID Branching), and #23 (Single-Point-of-Contact Primitives).

---

## J. Codebase Verification Audit (All `(verify)` Items & Latent Bugs)

### J.1 Psychology, Facets & Social Debt
| Finding | Exact Codebase Location | Impact / Required Remediation |
|---|---|---|
| **Facet-name drift (confirmed & expanded)** | `src/systems/social.system.ts:76-78` (`courage`, `valor`); `src/systems/psychology/thoughts.system.ts:182,191,192,224` (`aggression`, `diligence`, `patience`, `bravery`, `resilience`) vs `public/data/campaigns/*/personality_generation.json` (`cowardice, cruelty, generosity, greed, loyalty, ambition`; `realms-of-shroudgarde` is `{}`) | Social resistance always defaults to `50`; `inspired_valor`, `inspired_craft`, and `resilience` dampening are dead code. Fix by moving facet-to-behavior/break/inspiration bindings into data (`rules.psychology` / `SocialAction` JSON) instead of literal facet keys in `.ts`. |
| **Hardcoded trait IDs (Rule 21)** | `src/systems/social.system.ts:58-59` (`'fearsome'`, `'charismatic'`) | Replace with declarative `bonusTraitTags` / `StatModifier` targets evaluated by the `SocialAction` SPOC. |
| **Dual thought-writing pipelines (Rule 23)** | `src/systems/personality.system.ts:132-189` (`recordThought`) vs `src/systems/psychology/thoughts.system.ts:125-179` (`addTimedThought`) | `recordThought` writes untimed `Thought`s, skips `recalculateActorMood`, and detects `CoreValueViolated` by naive substring matching (`eventSummary.toLowerCase().includes(valueName.toLowerCase())` at line 171!). Consolidate onto `addTimedThought` + semantic `deedTags` matching before building Opinion Modifiers and Deeds. |
| **Player-only `relationshipAxes`** | `src/types/components/actor_components.types.ts:315` (`Readonly<Record<string, number>>`), consumed in `social.system.ts`, `utils/trade.ts:239`, `trigger/social.ts:237`, `trigger/social_consequences.ts:195`, `rendering/inspect_tooltip.ts:182` | Cannot store NPC↔NPC relationships. Must move to sparse pairwise edges keyed by target `EntityId` while retaining a read/write shim for legacy player-targeted triggers/markup. |
| **Hardcoded 6-need recovery formulas** | `src/systems/psychology/needs.system.ts:170-197` | `NeedsComponent.needs` is already an open `Record<string, NeedMeterState>`, and `createDefaultNeedsComponent` already accepts custom keys, but `processActorNeedsTick` hardcodes the 6 canonical needs in an `if/else if` chain. Evolve to declarative `NeedDefinition` rules. |

### J.2 Friendly-Fire Matrix Across All 6 Combat / Spell / Projectile Pipelines
| Pipeline | File & Line | Current Behavior on Allies | RAW / Desired Policy Gap |
|---|---|---|---|
| **3.5e Area Spells** | `src/rulesets/dnd35e/magic/target_category_filter.ts:133-150`, `spell_cast_resolver.ts:557,738` | Hits allies & self unless `validTargetCategories` excludes them or `meta.flags.judicious` sets `skipAllies=true`. | Good baseline; needs to delegate to shared Tier 1 policy SPOC so campaign/actor overrides work uniformly. |
| **3.5e Breath Weapons** | `src/rulesets/dnd35e/combat/breath_weapon_resolver.ts:359` | **Never hits allies** (`if (!isHostile(nextState, actorId, candId)) continue;`). | **Breaks 3.5e RAW** (breath cones/lines hit allies unless sculpted/excluded) and ignores campaign friendly-fire settings. |
| **3.5e Cleave** | `src/rulesets/dnd35e/combat/combat_exchange_phases.ts:206` | Filters `isHostile(state, attackerId, candId)`. | Matches RAW (attacker picks Cleave target); should still query policy SPOC for `mental_break:berserk` / `confused` states. |
| **Classic PBAoE Effects** | `src/systems/effects/spatial_effects.ts:129-135` | Hits allies unless `effectDef.targetFilters.factions` specifies `['hostile']`. | Should defer to unified policy SPOC when `targetFilters.factions` is omitted. |
| **Wand Zaps (bolt/beam/cone)** | `src/systems/zap.system.ts:104-108, 139-148` | **Always hits allies** (bolt stops at first `Fighter`; beam/cone hits all non-self entities). | Zero friendly-fire policy control; allies in front block bolts unconditionally. |
| **Thrown Projectiles** | `src/systems/projectile.system.ts:118-131` | **Always hits allies** (stops at first `Fighter` or `Structural` on 3D Bresenham line). | Zero friendly-fire policy control; `ranged.behavior.ts:49-79` also has **zero** line-of-fire ally check before throwing! |
| **AI Spell Avoidance** | `src/ai/spell.behavior.ts:20-41, 79-96` | Inline Euclidean `wouldAbilityHarmFriendlies` check (ignores walls/LoS/cone/line geometry). | Duplicate ad-hoc check (Rule 23); replace with `predictFriendlyFireExposure` SPOC. |

### J.3 Farming, Livestock & Labor Substrate
- **Verified absent:** Zero crop, soil, pasture, or livestock code/schemas exist in `src/` or `public/data/`.
- **Closed unions (Rule 21 debt):** `src/types/colony.types.ts:4,7` hardcode `DesignationKind` (6) and `LaborKind` (6), and `workshop.system.ts:23` embeds `DEFAULT_CRAFTING_RECIPES`.
- **Reusable substrate:** `ColonySimulationState` (`designations`, `stockpiles`, `reservations`, `workshops`, `timedTerrainReverts`), `FieldComponent` (`world_components.types.ts:205`), `readSeasonalCalendar` (`world_clock.system.ts:351`), and `getActiveOutdoorWeatherAt` (`macro_world.system.ts:625`).

### J.4 Save Persistence & Catch-Up Entry Points
- **Save schema versioning (`src/core/save.ts`):** Currently **no `saveSchemaVersion` field** or migration runner exists; `deserializeGameState` relies on optional-field defaults. Adding `Household`, `SocialGraphComponent`, `ScheduleComponent`, `LifeCycleComponent`, and population cohorts requires adding `saveSchemaVersion` + `migrateSerializedGameState` and extending `pruneOrphanEntities` (`save.ts:189-226`) and `computeSafeNextEntityId` (`save.ts:320-357`).
- **Existing Catch-Up Call Sites (exact hooks for Schedule & Crop LOD):**
  1. `src/systems/map/chunk_streaming.ts:379` (`applyAnalyticalChunkCatchUp` on chunk wake)
  2. `src/systems/map.system.ts:360` (`applyAnalyticalActiveGridCatchUp` on area re-entry using `savedTargetArea.lastVisitedTurn`)
  3. `src/systems/world_time_skip.ts:129, 274, 341` (`applyAnalyticalActiveGridCatchUp` during rest/wait/camp time skips)

### J.5 Pillar 5 Content Baseline (`docs/dnd35e/corpus/compendium/` vs `public/data/rulesets/dnd35e/`)
| Domain | Implemented JSON (`public/data/rulesets/dnd35e/`) | Reference Corpus (`docs/dnd35e/corpus/compendium/`) | Notes |
|---|---|---|---|
| **Classes** | **31** | 11 core PHB `.md` | Already ahead of core PHB (includes prestige/splat classes). |
| **Races / Monsters** | **91** | **975** `.md` (`under_1`, `cr_1`..`cr_57`, `template`) | Largest content gap; prioritize by unified-campaign regional CR bands. |
| **Spells** | **294** | **4,617** `.md` | Prioritize core PHB levels 0–9 + region-signature monster/caster spells. |
| **Other Implemented** | 150 feats, 255 items, 51 skills, 33 conditions, 22 domains, 20 subtypes, 16 templates, 16 psionic powers, 15 creature types, 10 maneuvers, 4 soulmelds, 1 skill trick | ~120 SRD rule specs in `docs/dnd35e/corpus/rules/` | Total: **1,013** ruleset JSON files. |

---

## K. Deep Dive 1 — Interpersonal Graph, Preferences, `SocialAction` & `Deed` Evaluator

### K.1 Sparse Pairwise Social Graph (`SocialGraphComponent`)
To avoid $O(N^2)$ memory/save bloat, store directed relationships **only for pairs that have interacted or share an authored/household bond**, with an explicit soft cap for low-significance acquaintances (`MAX_TRACKED_RELATIONS_PER_ACTOR`, pruning neutral decayed edges first).

```ts
/** Timed, explainable opinion entry (CK3-style) rendered directly in UI tooltips. */
export interface OpinionModifierEntry {
  readonly modifierId: string;        // e.g. 'shared_meal', 'insulted_deity', 'gift_loved'
  readonly label: string;
  readonly value: number;             // signed integer delta
  readonly appliedTurn: number;
  readonly expiresAtTurn?: number | undefined;
  readonly decayPerDay?: number | undefined;
  readonly stackCount: number;
  readonly maxStacks: number;
  readonly sourceTags?: ReadonlyArray<string> | undefined;
}

/** Directed typed bond slot (open string IDs validated against Tier 3 bond_types.json). */
export interface BondSlotRecord {
  readonly bondKind: string;          // e.g. 'friend', 'rival', 'partner', 'spouse', 'parent', 'child', 'master', 'ward'
  readonly strength: number;          // 0..100
  readonly establishedTurn: number;
  readonly roleTags?: ReadonlyArray<string> | undefined;
}

/** Sparse directed social edge from owner actor -> target EntityId (or persistent figure/cohort key). */
export interface DirectedSocialEdge {
  readonly targetEntityId: EntityId;
  /** Open axis map: loyalty, fear, respect, debt, resentment, affection, attraction (clamped -100..100). */
  readonly axes: Readonly<Record<string, number>>;
  readonly opinionModifiers: ReadonlyArray<OpinionModifierEntry>;
  readonly bonds: ReadonlyArray<BondSlotRecord>;
  readonly lastInteractionTurn: number;
  readonly interactionCounts?: Readonly<Record<string, number>> | undefined;
}

export interface SocialGraphComponent {
  readonly type: ComponentType.SocialGraph;
  /** Keyed by String(targetEntityId) for clean JSON serialization. */
  readonly edges: Readonly<Record<string, DirectedSocialEdge>>;
}
```

- **Backward-compatibility SPOC (`getDirectedSocialAxes` / `adjustDirectedSocialAxis`):** Reads `SocialGraphComponent.edges[String(targetId)]` first; if absent and `targetId` is the player, falls back to legacy `MemoryComponent.relationshipAxes`. `utils/trade.ts`, `trigger/social.ts`, `trigger/social_consequences.ts`, `social.system.ts`, and `inspect_tooltip.ts` all route through this single SPOC (Rule #23).
- **Derived Opinion Score SPOC (`computeDirectedOpinion(state, observerId, targetId)`):** Sums active `opinionModifiers` + facet/value compatibility delta (`PreferencesComponent` + `MemoryComponent.values`) + faction standing baseline + axis weights (configurable in `rules.social`), returning `{ total, breakdown[] }` for zero-effort tooltip explainability.

### K.2 `PreferencesComponent` (Likes, Dislikes, Taboos)
```ts
export interface PreferencesComponent {
  readonly type: ComponentType.Preferences;
  /** Semantic tag -> signed weight (positive = like/passion, negative = dislike). */
  readonly tagAffinities: Readonly<Record<string, number>>;
  /** Semantic tags considered taboo by this actor (merged with culture/deity taboos at evaluation time). */
  readonly tabooTags: ReadonlyArray<string>;
  /** Declarative romantic/social attraction filters read by RulesetContract eligibility hook. */
  readonly attractionTags?: ReadonlyArray<string> | undefined;
  readonly excludedAttractionTags?: ReadonlyArray<string> | undefined;
}
```
- **Three-Layer Generation SPOC (`generateActorPreferences`):** Deterministic merge of `species/creatureType defaults` → `faction/culture defaults` → `individual seeded roll` from a Tier 3 `preference_pools.json` registry.
- **Unified Tag Vocabulary (Rule #21):** Uses the exact tags already on items (`material:gold`, `edible:sweet`), jobs (`job:smithing` → RimWorld/DF passion!), weather (`weather:rain`), places (`place:tavern`), creatures (`type:undead`), and deeds (`act:theft`, `act:desecration`).

### K.3 Declarative `SocialAction` Registry & Cartridge Hooks
```ts
export interface SocialActionDefinition {
  readonly id: string;                           // e.g. 'compliment', 'gift', 'flirt', 'intimidate', 'propose'
  readonly label: string;
  readonly category: 'friendly' | 'romantic' | 'hostile' | 'commerce' | 'mentorship' | 'ritual';
  readonly patienceCost: number;
  readonly cooldownTurns: number;
  readonly requires?: {
    readonly minOpinion?: number | undefined;
    readonly axisBounds?: Readonly<Record<string, { readonly min?: number; readonly max?: number }>> | undefined;
    readonly requiredBonds?: ReadonlyArray<string> | undefined;
    readonly forbiddenBonds?: ReadonlyArray<string> | undefined;
    readonly requirePrivacy?: boolean | undefined;
    readonly requireEligibilityKind?: 'romance' | 'intimacy' | 'reproduction' | 'taming' | undefined;
    readonly requiredPlaceTags?: ReadonlyArray<string> | undefined;
  } | undefined;
  readonly skillCheck?: {
    readonly cartridgeSkillRef: string;          // e.g. 'diplomacy', 'bluff', 'intimidate', 'handle_animal'
    readonly resistanceFacetKey?: string | undefined; // data-driven, fixes social.system.ts bug!
    readonly baseDc: number;
  } | undefined;
  readonly onSuccess: ReadonlyArray<SocialActionEffect>; // axisDelta | opinionMod | bondTransition | needSatisfy | thoughtSlot | markupDelta | gossipShare | conceptionCheck | emitDeed
  readonly onFailure?: ReadonlyArray<SocialActionEffect> | undefined;
  readonly preferenceMatchTags?: ReadonlyArray<string> | undefined;
  readonly deedTags?: ReadonlyArray<string> | undefined;
}
```
- **New `RulesetContract` Hooks (in `src/types/ruleset.types.ts`):**
  - `evaluateInterpersonalEligibility?(state, actorId, targetId, kind: 'romance' | 'intimacy' | 'reproduction' | 'taming'): { allowed: boolean; reason?: string; dcModifier?: number }` — fulfills Decision #2. D&D 3.5e checks sapience (INT ≥ 3 for romance/consent), creature type/size/kin rules, and attitude; Classic uses campaign tag rules.
  - `projectAttitudeFromOpinion?(state, observerId, targetId, opinionScore: number): AttitudeTier` — projects Console opinion onto the 3.5e 5-step attitude ladder (`hostile`..`helpful`) without duplicating state.
- **Consolidation (`Rule #23`):** Existing `intimidate`, `persuade`, `feint` in `social.system.ts` become three entries in `social_actions.json` routed through `executeSocialAction(state, actorId, targetId, actionId, payload)`.

### K.4 Generalized `Deed` Evaluator SPOC (Morality & Witnesses)
Rather than building a parallel morality engine, generalize `src/systems/reputation.system.ts:findCrimeWitnesses`:
```ts
export interface WitnessedDeed {
  readonly actorId: EntityId;
  readonly targetEntityId?: EntityId | undefined;
  readonly deedTags: ReadonlyArray<string>;      // e.g. ['act:theft', 'act:harm_innocent', 'act:charity', 'act:desecration']
  readonly severity: number;                     // 1..100
  readonly areaId: string;
  readonly coord: { readonly x: number; readonly y: number; readonly z: number };
  readonly requireLoSWitnesses: boolean;
}
```
One SPOC `evaluateWitnessedDeed(state, deed)`:
1. Reuses `findCrimeWitnesses` (3D LoS + `IdentityMaskComponent` suspicion escalation).
2. For each witness, scores `deed.deedTags` against their `MemoryComponent.values`, `PreferencesComponent.tabooTags`, and `SocialGraphComponent` bonds to `targetEntityId` (e.g., harming a witness's `spouse`/`kin` amplifies severity and adds grief/vengeance thoughts + opinion modifiers + grudges).
3. Feeds faction standing & `alliedFactionRippleRatio` (existing `reputation.system.ts`).
4. Evaluates actor's `ReligionComponent` deity taboos/tenets (`religion.system.ts:recordDeityFavorDelta` / `recordTabooViolation`) and `InvariantTrackComponent` watches (oaths/vows).
5. Emits a `DeedWitnessed` event into `gossip.system.ts` so scandals, heroics, and betrayals propagate as rumors!

---

## L. Deep Dive 2 — Utility AI, Schedules/LOD, Data-Driven Jobs & Friendly-Fire SPOC

### L.1 Backward-Compatible Utility AI (`ai.system.ts`)
`src/systems/ai.system.ts:96-112` already scores `entry` via `(behaviors.length - index) * 1000 + facetWeights`. Extend `AIBehaviorEntrySchema` cleanly:
```ts
export type ResponseCurveKind = 'linear' | 'quadratic' | 'inverse' | 'logistic' | 'step';

export interface UtilityConsideration {
  readonly input:
    | { readonly kind: 'need_deficit'; readonly needId: string }         // (max - current) / max in [0..1]
    | { readonly kind: 'hp_ratio' }                                      // hp / maxHp
    | { readonly kind: 'schedule_match'; readonly activityId: string }   // 1 if active block matches, else 0
    | { readonly kind: 'threat_present'; readonly radius: number }       // 0..1 scaled by proximity/count
    | { readonly kind: 'facet'; readonly facetId: string }               // value / 100
    | { readonly kind: 'bond_present'; readonly bondKind: string; readonly radius: number }
    | { readonly kind: 'has_available_job'; readonly jobTag?: string };
  readonly curve: ResponseCurveKind;
  readonly slope?: number | undefined;
  readonly threshold?: number | undefined;
  readonly weight: number;
}
```
- **Scoring formula:** If `entry.considerations` is absent, use the existing `(length - index) * 1000 + facetWeights` formula (100% zero-breakage for all existing campaigns). If present, compute `baseScore + sum(evaluateCurve(input) * weight)` (plus a small hysteresis bonus for the currently active non-combat activity to prevent oscillation).
- **Explainability:** Store an optional non-persisted (or debug-only) `lastUtilitySnapshot` `{ chosenBehaviorId, activeScheduleActivity, topScores[] }` for the AI Inspector (Pillar 2 + Pillar 3).

### L.2 `ScheduleComponent`, Place Tags & Lazy LOD Catch-Up
```ts
export interface ScheduleBlock {
  readonly id: string;
  readonly startHour: number;                    // 0..23 (supports both phase-aligned and hourly blocks)
  readonly endHour: number;
  readonly activityId: string;                   // 'sleep', 'work', 'eat', 'socialize', 'worship', 'patrol', 'leisure'
  readonly placeTag: string;                     // 'place:home', 'place:workplace', 'place:tavern', 'place:shrine'
  readonly seasons?: ReadonlyArray<MacroSeason> | undefined;
  readonly dayOfWeekMask?: number | undefined;   // optional bitmask for market/holy days
  readonly priority: number;                     // interrupts (combat, critical need <= 15) outscore this
}

export interface ScheduleComponent {
  readonly type: ComponentType.Schedule;
  readonly templateId: string;                   // resolved from Tier 3 schedules.json (inherited from Occupation)
  readonly boundPlaces: Readonly<Record<string, { readonly areaId: string; readonly x: number; readonly y: number; readonly z: number }>>;
  readonly overrides?: ReadonlyArray<ScheduleBlock> | undefined;
  readonly lastScheduleSyncTurn: number;
}
```
- **Lazy Catch-Up SPOC (`applyActorScheduleCatchUp(state, areaId, elapsedTurns)`):**
  - Invoked at all 3 existing catch-up boundaries (`chunk_streaming.ts:379`, `map.system.ts:360`, `world_time_skip.ts:129,274,341`).
  - For every non-player actor with `ScheduleComponent` whose `lastScheduleSyncTurn < state.globalTurn` and who is **not in player FOV** (`!isTileKeyInFov`):
    1. Resolves active `ScheduleBlock` from `readWorldClock(state)` + `readSeasonalCalendar(state)`.
    2. Analytically adjusts `NeedsComponent` for elapsed sleep/work/meal hours (closed-form, zero per-turn loop).
    3. Teleports the actor to the nearest walkable tile of `boundPlaces[block.placeTag]` (respecting multi-Z & footprint occupancy).
    4. Updates `lastScheduleSyncTurn = state.globalTurn`.

### L.3 Data-Driven `JobType` & `Occupation` Registries (Evicting Closed `LaborKind`)
- Replace `LaborKind` & `DesignationKind` closed unions (`src/types/colony.types.ts:4,7`) with `string` IDs validated against Tier 3 `job_types.json` and `occupations.json` (preserving the 6 built-in IDs `mining, chopping, hauling, building, harvesting, crafting` as seed entries in the registry).
- **Focus → Work Rate (`Rule #17`):** Compute numeric `focusWorkRateMultiplier` (`0.5`–`1.5`, keyed as a `StatModifier` target `'work_rate_multiplier'`) from `NeedsComponent` + `MemoryComponent.moodTier` + `PreferencesComponent.tagAffinities['job:' + jobTypeId]` (passion bonus!).
- **Farming & Livestock on Existing Primitives:**
  - **Crop Plots:** Reuse `TileDesignation` (`kind: 'till' | 'sow' | 'water' | 'tend' | 'harvest'`) + a lightweight `CropPlotState` map in `ColonySimulationState` (`cropId`, `stage`, `growthProgress`, `moisture`, `plantedTurn`, optional `strainModifiers`). Analytical catch-up computes growth delta in $O(1)$ on chunk wake using `readSeasonalCalendar` + `getActiveOutdoorWeatherAt` + soil moisture!
  - **Pasture Zones:** Reuse `StockpileZone`-style spatial zone (`PastureZone` in `ColonySimulationState`: `cells`, `carryingCapacity`, `speciesTags`, `forageLevel`). Livestock are normal Actors (`Rule #18`) with `ControllerLinkComponent` (`role: 'livestock'`) and care/yield timers (`milk`, `shear`, `egg`) resolved as standard `JobType` tasks on the blackboard.

### L.4 Unified Friendly-Fire Policy SPOC (`src/systems/combat/friendly_fire.ts`)
```ts
export type FriendlyFirePolicy = 'never' | 'aoe_only' | 'line_of_fire' | 'always';
export type AttackDeliveryKind = 'melee_single' | 'melee_cleave' | 'ranged_projectile' | 'aoe_spell' | 'aoe_breath' | 'wand_zap' | 'explosion';

export interface FriendlyFireDecision {
  readonly canHarmCandidate: boolean;
  readonly policyApplied: FriendlyFirePolicy;
  readonly reason: string;
}
```
- **Precedence:** Actor mental break/confusion (`always`) → Ability/Spell explicit override (`judicious` / `sculpt_spell` / `targetFilters`) → `RulesetContract.resolveFriendlyFirePolicy?` (e.g., 3.5e RAW: `aoe_only` for spells & breath, `never` for Cleave) → Campaign `rules.combat.friendlyFirePolicy` → Console default (`'aoe_only'`).
- **Two exports:**
  1. `canAttackHarmTarget(state, sourceId, candidateId, deliveryKind, override?)` — wired into all 6 pipelines in §J.2.
  2. `predictFriendlyFireExposure(state, sourceId, affectedCoords, deliveryKind, override?)` — shared by `spell.behavior.ts`, `ranged.behavior.ts`, and player targeting UI warning indicators (replaces inline `wouldAbilityHarmFriendlies`).

---

## M. Deep Dive 3 — Population Ledger, Promote/Demote SPOC, Life Cycle & End-State Framework

### M.1 Compact Ring-2 Population Ledger (Worker- & Save-Safe)
Extend `MacroSiteRecord` and `MacroWorldState` (`src/types/macro_world.types.ts`) with compact aggregate buckets (no per-citizen objects in Ring 2!):

```ts
export interface UrbanPopulationCohort {
  readonly cohortId: string;           // deterministic key: `${siteId}:${speciesId}:${stageId}:${occupationId}:${factionId}`
  readonly speciesId: string;          // links to Tier 3 template/race selector tags
  readonly stageId: string;            // 'juvenile' | 'adult' | 'elder' (from StageTable)
  readonly occupationId: string;       // links to Tier 3 occupations.json
  readonly factionId: string;
  readonly count: number;              // total living abstract members NOT currently promoted
  readonly promotedIndices: ReadonlyArray<number>; // cohort indices currently materialized as live/persistent entities
}

export interface WildPopulationBucket {
  readonly regionKey: string;          // biome + continent sector key
  readonly speciesId: string;
  readonly count: number;
  readonly carryingCapacity: number;
  readonly preySpeciesIds?: ReadonlyArray<string> | undefined;
  readonly seasonalMigrationBias?: Readonly<Record<MacroSeason, number>> | undefined;
}

/** Minimal delta retained when a low-significance promoted NPC is demoted back into a cohort. */
export interface DemotedIndividualDelta {
  readonly cohortId: string;
  readonly memberIndex: number;
  readonly name: string;
  readonly title?: string | undefined;
  readonly scars: ReadonlyArray<string>;
  readonly notableEdges: ReadonlyArray<{ readonly targetEntityId: EntityId; readonly opinionDelta: number; readonly bonds: ReadonlyArray<string> }>;
  readonly lastDemotedTurn: number;
}
```
- **Ring 2 Tick (`advanceMacroWorldTicks`):** Runs $O(\text{sites} \times \text{cohorts})$ integer demographic updates (births from adult cohorts when `foodStock` > threshold, aging shifts across stages, raid casualties distributed proportionally across cohorts, predator/prey Lotka-Volterra clamped step for `WildPopulationBucket`). Keeps Ring 2 worker messages under a few KB.

### M.2 Deterministic Promote / Demote SPOC (`src/systems/macro/population_bridge.ts`)
- **`promoteCohortMemberToEntity(state, cohortId, spawnCoord, requestedIndex?)`:**
  1. Picks lowest unused `memberIndex` not in `cohort.promotedIndices` (or re-draws a specific `DemotedIndividualDelta` index).
  2. Seeds a deterministic PRNG from `(macroWorld.worldSeed, cohortId, memberIndex)` to synthesize consistent `IdentityComponent`, `PreferencesComponent`, `MemoryComponent` facets/values, `LifeCycleComponent` age, `Occupation` → `ScheduleComponent`, and `LaborProfileComponent`.
  3. Overlays any stored `DemotedIndividualDelta` (restoring scars, name, and notable bonds).
  4. Spawns the real Actor via `spawnEntity` (invoking `activeRuleset.onEntitySpawned`), tags it with `CohortOriginComponent { cohortId, memberIndex, significanceScore }`, decrements `cohort.count`, appends `memberIndex` to `cohort.promotedIndices`, and applies `applyActorScheduleCatchUp`.
- **`demoteEntityToCohort(state, entityId)` (called on chunk eviction / area unload):**
  - **Significance Gate:** Never demote if the entity is a `Player`, controlled companion (`ControllerLink`), `Nemesis`, `Household` member of the player, quest target, or has `SocialGraph` bonds with the player (such entities stay in `persistentEntities` / `evictedChunkEntities`).
  - Otherwise, extracts a compact `DemotedIndividualDelta` (if any scars/bonds exist; bounded LRU cap per site), increments `cohort.count`, removes `memberIndex` from `cohort.promotedIndices`, and removes the entity cleanly.
- **Death Consistency Hook (`death.system.ts`):** When an entity with `CohortOriginComponent` dies permanently, remove `memberIndex` from `cohort.promotedIndices` *without* incrementing `cohort.count` (and record a site casualty delta).

### M.3 Life Cycle, Households, Reproduction & Taming
- **`LifeCycleComponent` (`Rule #18`):** `{ birthTurn, stageTableId, currentStageId, lifespanDays, gestation?: { partnerEntityId?, fatherTemplateId?, conceptionTurn, dueTurn, offspringCount, isEgg } }`.
  - Stage transitions apply/swap declarative `StatModifier` + `RuleOverride` bundles via `sourcePath: "lifecycle:stage/<stageId>"` (using `revokeModifiersByPathPrefix` per `Rule #19`).
  - **3.5e PHB Aging:** Tier 3 `stage_tables.json` holds exact PHB race aging thresholds (`middle`: -1 Str/Dex/Con, +1 Int/Wis/Cha; `old`: -2/+1; `venerable`: -3/+1; max-age dice formula).
- **`HouseholdRecord` (top-level `GameState.households: Record<string, HouseholdRecord>`):** `{ id, name, headEntityId, memberEntityIds[], homeAreaId, homeCoord, sharedStockpileId?, treasuryCopper, livestockEntityIds[] }`. Registered in `save.ts` (`pruneOrphanEntities` + `computeSafeNextEntityId`). Supports future heir continuation (Decision #3) with zero schema changes.
- **Reproduction SPOC (`resolveReproductionAttempt`):**
  1. Checks `RulesetContract.evaluateInterpersonalEligibility(state, actorA, actorB, 'reproduction')`.
  2. Checks `LifeCycleComponent` stage capability (`canReproduce: true`) + species compatibility table (Tier 3 JSON).
  3. Rolls conception → attaches `gestation` timer (or spawns an `Egg` item entity with incubation timer if species `birthMode === 'egg'`).
  4. On due turn / hatch: constructs offspring as a standard Actor (`Rule #18`) via **template composition** (blending parents' race/template overlays per species compatibility table, inheriting blended facets/preferences ± mutation, attaching `juvenile` stage overlay and `kin` bonds in `SocialGraphComponent`).
- **Taming & Companions (`ControllerLinkComponent` extension):** Add optional `{ role?: 'companion' | 'mount' | 'livestock' | 'guard' | 'laborer' | 'pet'; bondStrength?: number; domesticated?: boolean; careNeedIds?: ReadonlyArray<string> }` to `ControllerLinkComponent`. Wild animals captured as juveniles become `domesticated: true` upon reaching adulthood (matching 3.5e RAW "rear from infancy"), while Wild Empathy / Handle Animal operate through the `SocialAction` SPOC.

### M.4 Declarative End-State & Legacy Framework
- Extend `UIMode` with `UIMode.CampaignEnding` (preserving `UIMode.GameOver` as a defeat specialization).
- Tier 3 `end_conditions.json`: `{ id, kind: 'victory' | 'defeat' | 'retire', title, epilogueTemplate, conditions: TriggerCondition[], priority, allowContinueAfter? }`.
- Single Tier 1 SPOC `evaluateCampaignEndConditions(state)` evaluated at turn end (plus manual "Retire" action from the Homestead/Camp UI) → builds a `LegacySummaryDTO` aggregating turns survived, world years elapsed, homestead prosperity, household & bond highlights, faction/deity standings, quests completed, and notable `historicalLedger` entries.

---

## N. Cross-Cutting Architecture Audits (`AGENTS.md` Rules #9, #15, #21, #23)

### N.1 Existing Primitives & Fragmentation Audit (`Rule #23`)
| Operation / Concern | Existing Codebase State | Canonical SPOC Strategy |
|---|---|---|
| **Thought recording & mood** | Split across `personality.system.ts:recordThought` & `thoughts.system.ts:addTimedThought` | **Consolidate** into `addTimedThought` (retiring `recordThought` or making it a thin wrapper). |
| **Social axes & interactions** | Player-only `MemoryComponent.relationshipAxes` + 3 hardcoded verbs in `social.system.ts` | **Extend/Replace** with `SocialGraphComponent` + `executeSocialAction` SPOC + legacy read-through shim. |
| **Witnesses, crimes, taboos & oaths** | Split across `reputation.system.ts`, `religion.system.ts`, and `InvariantTrackComponent` | **Unify** behind `evaluateWitnessedDeed` SPOC delegating to all three without duplicate LoS scans. |
| **Friendly-fire resolution** | 6 divergent implementations across spells, breath, cleave, PBAoE, zaps, projectiles + inline AI check | **Create** `canAttackHarmTarget` & `predictFriendlyFireExposure` SPOCs; wire into all 6 + AI. |
| **AI decision scoring** | `ai.system.ts:96-112` already has linear `weightModifiers` priority scoring | **Extend** in place with optional `UtilityConsideration[]`; keep legacy profiles 100% compatible. |
| **Dormant area/chunk catch-up** | `chunk_catchup.ts` called from `chunk_streaming.ts`, `map.system.ts`, `world_time_skip.ts` | **Extend** those 3 call sites with `applyActorScheduleCatchUp` & `applyCropPlotCatchUp`. |
| **Labor jobs & workshops** | `job_blackboard.ts`, `labor.behavior.ts`, `workshop.system.ts` (closed `LaborKind`) | **Generalize** `LaborKind`/`DesignationKind` to open Tier 3 `JobType` registry; reuse reservation blackboard. |
| **Macro-to-micro materialization** | `legends_simulator.ts` (`persistentEntities`) + `site_materializer.ts` | **Extend** with `promoteCohortMemberToEntity` / `demoteEntityToCohort` SPOC sharing `persistentEntities`. |

### N.2 Cascading Effects Matrix (`Rule #15`)
| Change | Upstream (Callers / Producers / Authors) | Downstream (Consumers / Renderers / Saves) | Lateral (Mirrors / Validators / Editor / Docs) |
|---|---|---|---|
| **Pairwise `SocialGraphComponent` + `PreferencesComponent`** | `spawnEntity`, `social.system.ts`, `executeSocialAction`, dialogue consequences, `evaluateWitnessedDeed` | `utils/trade.ts`, `trigger/social.ts`, `inspect_tooltip.ts`, `gossip.system.ts`, `save.ts` (pruning dead `EntityId` edges) | Campaign JSON schemas (`social_actions.json`, `bond_types.json`, `preference_pools.json`), `run-validator.ts`, Campaign Editor tabs, `SSOT_CONSOLE.md` |
| **Data-driven `JobType` & `Occupation` registries** | `designation.system.ts`, `workshop.system.ts`, `labor.behavior.ts`, Homestead Resident Board UI | `ActiveLaborJobState`, `LaborProfileComponent`, `ColonySimulationState`, `save.ts` migration | Replace closed `LaborKind`/`DesignationKind` Zod enums in `colony.types.ts` & `campaign/`, Editor blueprint/recipe forms, `default` & showcase campaign JSONs |
| **Utility AI + `ScheduleComponent` + LOD Catch-Up** | `ai.system.ts`, `chunk_streaming.ts:379`, `map.system.ts:360`, `world_time_skip.ts:129,274,341` | Pathfinding (`pathfinding_hpa.ts`), `NeedsComponent`, AI Inspector debug overlay, `save.ts` | `ai.json` Zod schema (`considerations`), `schedules.json` schema, area/entity place-tag validation in `run-validator.ts` |
| **Friendly-Fire Policy SPOC** | `target_category_filter.ts`, `breath_weapon_resolver.ts`, `combat_exchange_phases.ts`, `spatial_effects.ts`, `zap.system.ts`, `projectile.system.ts` | `spell.behavior.ts`, `ranged.behavior.ts`, targeting cursor warning preview, `reputation.system.ts` (accidental ally hits!) | `rules.combat.friendlyFirePolicy` schema, existing D&D 3.5e breath-weapon regression tests (verify whether any test assumes allies are exempt!) |
| **Population Cohort Ledger + Promote/Demote** | `macro_world.system.ts`, `world_sim.worker.ts`, `legends_simulator.ts`, `site_materializer.ts` | `death.system.ts` (cohort decrement), `chunk_streaming.ts` (demote on evict), `save.ts` (`pruneOrphanEntities` + `computeSafeNextEntityId`) | `MacroWorldConfigSchema`, `worker.types.ts` message payloads, `localStorage` save budget tests, `SSOT_CONSOLE.md` |
| **Life Cycle, `Household` & End-State Framework** | `world_clock.system.ts` (`onWorldHourElapsed` / day-crossed hook), `death.system.ts`, `executeSocialAction` | `UIMode.CampaignEnding` screen, `LegacySummaryDTO`, `evaluateDnD35eEntityDAG` (aging `StatModifier`s), `save.ts` `saveSchemaVersion` | `stage_tables.json`, `end_conditions.json`, `CampaignManifestSchema.features`, `rules.lifeSim`, `run-validator.ts`, `ARCHITECTURE.md` |

### N.3 Architectural Pushbacks & Risk Guardrails (`Rule #9`)
1. **Save Size & `localStorage` 5 MB Ceiling:** `save.ts:558` serializes the entire `GameState` to a single `localStorage` JSON string (`roguelike_save`), while only chunk TypedArrays live in IndexedDB. Dense NPC↔NPC social graphs, large `opinionModifiers` arrays, or unbounded `DemotedIndividualDelta` caches will blow past 5 MB in a large unified campaign.
   - **Guardrail:** Enforce strict sparsity (only store edges with non-zero state), cap `DemotedIndividualDelta` per site (e.g., top 32 by significance), prune expired `OpinionModifier`s during `serializeGameState`, and consider migrating full `SerializedGameState` blob storage to IndexedDB (keeping a tiny index/pointer in `localStorage`) before Pillar 4 scales up.
2. **Don't Simulate Full Macroeconomic Pricing in Ring 2 Initially:** §F mentions wages/prices alongside demographics. Dynamic multi-commodity market equilibrium inside Ring 2 is a notorious time sink with low player visibility.
   - **Recommendation:** Keep Ring 2 settlement state to `foodStock`, `prosperity`, `housingCapacity`, and `cohorts[]`, and derive shop markup/scarcity modifiers from `foodStock` & `prosperity` via a simple linear curve in `utils/trade.ts`.
3. **Avoid Crop Genetics + Soil Chemistry Over-Engineering on Pass 1:** Elin-style crop strain traits are great as optional `StatModifier`s on harvested seeds, but don't build a multi-nutrient (N-P-K) soil simulation on Pass 1. Soil moisture (already driven by weather/watering) + season window + optional single crop-quality/strain modifier covers 90% of the fun at 10% of the complexity.
4. **Showcase Classic Campaign Choice (Round-2 Q1):** Strongly recommend **`shroudgarde`** (33 areas, 9 quests, already has towns + `farms` areas + `orlane_east` peasants) or a small slice of **`default`** (8 areas, fast for automated tests) — **NOT `megacampaign`** (689 entities, 0 quests, huge noisy test surface). Best split: add minimal life-sim smoke coverage to `default` for fast regression tests, and make **`shroudgarde`** the rich playable Classic showcase!
5. **Dual Feature Flags (`manifest.features` vs `rules.lifeSim`):** Put coarse opt-in flags on `CampaignManifest.features` (`lifeSim?: boolean`, `schedules?: boolean`, `ecology?: boolean`) so the Campaign Selection UI can advertise capabilities before loading `rules.json`, and put detailed tuning numbers in `rules.lifeSim` (mirroring `rules.macroWorld`).

---

# Part 4 — Comparative Game & Mod Systems Research (External Precedents)

> Mechanical and architectural analysis of external roguelikes, life-sims, visual novels, and RPG social/intimacy mod frameworks—focused strictly on reusable **systems design, data models, agency loops, consent/privacy rules, jobs, homesteading, and progression**. Every borrowed pattern is mapped onto our Three-Tier architecture (`Rule #16`) and `Rule #21` data-driven purity.

---

## O. Per-Title Mechanical Breakdown

### O.1 *Elona* / *Elona+* / *Elona+ Custom-GX*
- **Notice-Board Jobs & Civic Economy:** Towns generate varied, repeatable non-combat and hybrid jobs (*delivery, escort, hunting/subjugation, harvest runs, street music performance for tips/tickets*). Property ownership carries recurring **taxes** (unpaid taxes drop **Karma** and summon guards/collectors), giving passive income real stakes.
- **Modular Real Estate Deeds (`Shop`, `Farm`, `Ranch`, `Museum`):** Each property type runs a distinct gameplay loop off the same underlying entity/inventory substrate:
  - *Shop:* Assign a companion/resident as shopkeeper; sales volume scales with their **Charisma + Negotiation** skills while the player adventures.
  - *Ranch:* Assign a breeder creature → periodically spawns offspring/drops (corpses/materials).
  - *Museum:* Display rare trophies/figurines → generates passive tourism/fame income.
- **Gene Engineering & Anatomical Grafting:** Fusing donor traits/skills/body parts onto companions directly parallels our **Rule #18 anatomical `EquipmentSlotInstance[]`** + composable template overlays (extra limbs, granted skills, innate traits without hardcoding species).
- **Custom-GX Pet Custom AI:** Exposing rule/threshold priorities for companion combat and healing decisions gives players deep agency over allies without tedious turn-by-turn micromanagement.
- **Lightweight Intimacy & Night-Life Loops:** *"Spend the night"* / succubus sleep-window interactions tie directly into **Charisma checks**, **schedule windows** (sleeping targets), minor **gold/XP exchange**, and **Karma** consequences—proving intimacy can be a clean systemic `SocialAction` with real RPG hooks rather than an isolated minigame.
- **What to avoid:** Opaque RNG-heavy marriage/egg mechanics and degenerate corpse-grinding stat-potential loops.

### O.2 *Elin* (Noa's Sandbox Successor to *Elona*)
- **Hearthstone + Resident Board + Settlement Policies:** The cleanest homestead-governance architecture in modern roguelikes:
  - Upgrading the **Hearthstone** raises resident caps and unlocks **Policies** (declarative settlement laws acting as an automation & tuning tech tree: *Delegated Farming*, *Open for Business*, *Weed Control*, *Soil Enhancement*, *Auto-Tax Transfer*).
- **Dual `Job` + `Hobby` Resident Slots:** Every NPC rolls (or is assigned) **one primary Job** (economic output: *Blacksmith, Cook, Farmer, Fisher, Guard, Cleaner, Nurse, Innkeeper*) and **one Hobby** (secondary passive bonus + autonomous off-hours activity). Bed quality directly scales resident output—giving furniture/room quality a clear mechanical payoff!
- **Territory Fertility Cap (Better Than N-P-K Chemistry!):** Instead of complex multi-nutrient soil tiles, a homestead has a single **Fertility Pool** drained by every planted crop, tree, and weed; exceeding the cap causes crops to crumble. Players expand the cap by clearing weeds, enacting *Soil* policies, and recruiting *Farmer/Gardener* residents with good beds. Adjacent same-species crops propagate **seed trait/quality upgrades**.
- **Shipping Chest & Tourism / Hospitality:** A single **Shipping Chest** converts surplus farm/craft output into money and settlement rank; placing unique non-duplicate exhibits + comfortable guest beds attracts **tourists** who pay lodging fees and react to music/hospitality.
- **Livestock Pastures:** Tamed animals assigned to pastures breed and yield periodic products (*milk, eggs, wool/meat*) without manual micromanagement.
- **What to avoid:** Over-abstracting offspring/lineage into purely random egg drops; our `LifeCycleComponent` + `HouseholdRecord` should preserve real kin graphs and multi-generational continuity.

### O.3 *Ultima Ratio Regum* (URR)
- **Top-Down Cultural & Religious Value Chain:** Abstract culture/religion tenets cascade down into **material norms** (preferred clothing, restricted architectural zones, sacred/taboo items, greeting protocols). Wearing taboo attire or trespassing in sacred spaces triggers immediate NPC suspicion/hostility.
- **4-Axis Conversational Modulators:** NPC dialogue responsiveness is governed by four orthogonal dials: *Sentence Complexity*, *Education*, **Patience** (how many interactions/questions before they cut you off), and **Privacy** (threshold required before sharing sensitive rumors/secrets). `Patience` and `Privacy` plug directly into our `SocialAction` `patienceCost` and `gossip.system.ts`!
- **Context-Aware Social Evaluation:** NPCs evaluate what the player is **wearing, wielding, and aligned with** before selecting tone and cooperation level.
- **What to avoid:** Heavy procedural linguistic dialect generation on Pass 1 (high UI/readability complexity for limited tactical return).

### O.4 *Corruption of Champions* (CoC / CoC2) & *Lilith's Throne* *(Systems Analysis)*
- **Camp-to-Community Progression (CoC):** Starting from a bare camp and growing organically as recruited followers move in, take camp routines, and interact with each other—ideal pacing for our homestead onboarding.
- **Orthogonal Psychological & Influence Axes (CoC):** Tracking independent axes (*Affection/Trust* vs *Corruption/Obedience/Fear*) lets the same NPC branch into genuinely different relationship arcs rather than a single linear "hearts" meter.
- **Composable Anatomical & Subspecies Diffs (CoC & *Lilith's Throne*):** Every body feature (ears, tail, wings, stature, skin/scales, reproductive anatomy) is a modular trait layer rather than a monolithic race sheet—matching our **Rule #18 Universal Actor Symmetry** and **Rule #19 `sourcePath` overlays**.
- **Tag-Based Attraction & Preference Matrix (*Lilith's Throne*):** Attraction is computed declaratively from orientation tags + physical feature/subspecies likes/dislikes + personality/proclivity tags (`PreferencesComponent.attractionTags` & `tagAffinities`), ensuring NPCs feel genuinely distinct in *who* they respond to.
- **Deterministic Math for Conception & Subspecies Inheritance (*Lilith's Throne*):** Instead of arbitrary flat RNG, conception evaluates explicit numeric modifiers (`fertility`, `virility`, contraceptives/items/perks—where effective fertility `<= 0` guarantees zero chance) routed through our **Rule #17 `StatModifier`** stack, and offspring species follow a clean declarative inheritance table (`species_compatibility.json`).
- **Room-Assigned Occupant Jobs (*Lilith's Throne*):** Estate rooms unlock specific occupant roles (*housekeeping/maid, guard, craft assistant, tavern/hospitality/escort work*), with stress/loyalty/upkeep trade-offs.
- **What to avoid:** Hardcoding massive per-NPC custom branches in engine code; keep narrative prose in Tier 3 dialogue/event JSON keyed off generic tags, axes, and bond types.

### O.5 *Angels with Scaly Wings* (AwSW)
- **Opportunity Cost via Time Slots:** Limited daily social windows mean spending an evening with one NPC naturally carries trade-offs with others—making schedules (`ScheduleComponent`) and time management emotionally meaningful.
- **Per-Encounter Mood & Momentum Gating:** Rather than allowing infinite gift-spam in a single turn to jump from Stranger to Soulmate, each date/social scene evaluates conversation/choice quality and transitions relationship momentum (*Warming / Good / Cooled / Burned*).
- **Persistent Choice Memory & Multi-Tier Endings:** Tracking narrative/relationship flags across arcs powers **character-specific Good/Bad endings** plus **Global Neutral / Dark / True endings**—directly informing our declarative `end_conditions.json` and `LegacySummaryDTO`.
- **What to avoid:** Permanent one-mistake chapter lockouts; in an open sandbox, failed advances should cool momentum and create timed negative `OpinionModifier`s rather than dead-ending permanently (save for severe betrayals).

### O.6 *Skyrim* Mod Ecosystem (*SexLab* / *OStim* / *ORomance* / *SexLab Aroused* / *Fertility Mode*), *RimWorld RJW* & *The Sims 4* (*WickedWhims* / *WonderfulWhims*)
- **The `WonderfulWhims` vs. `WickedWhims` Clean Layer Split (Gold-Standard Architecture):**
  - *WonderfulWhims* runs the **exact same core engine**—Attractiveness, Personality Impressions, Fertility Cycles & Contraception, Modesty/Privacy, and Autonomous Romance—purely in a clean PG-13/fade-to-black presentation, while *WickedWhims* layers explicit content on top of the exact same hooks.
  - **Direct mapping to Decision #2:** Tier 1 Core Engine ships the complete, clean, PG-13 social/attraction/courtship/privacy/fertility/autonomy simulation; campaigns opt into tone (`off` / `romantic_fade` / `systemic_intimacy`) purely via `rules.lifeSim` flags and Tier 3 `SocialAction` / `NeedDefinition` JSON registries.
- **Stepped Courtship, Exclusivity & Jealousy (*ORomance*):** Explicit relationship progression (*Acquaintance → Friend → Crush/Dating → Partner → Spouse*), explicit **exclusivity/polyamory rules** (cultural, religious, or personal traits), and emergent **cheating/jealousy/breakup/divorce** fallout when witnessed or leaked via gossip.
- **Physiological/Intimacy Needs & Environmental Privacy (*RJW* & *WickedWhims*):**
  - Intimacy/arousal can be modeled as an **optional data-driven `NeedDefinition`** (omitted by default in classic/non-life-sim campaigns or for constructs/undead) that feeds Utility AI considerations and lowers/raises social resistance.
  - **Spatial Privacy Checks:** Evaluating whether a tile/room has non-participating LoS witnesses (`isPrivateLocation`) drives embarrassment, scandal, modesty taboos, or guard/deity intervention—reusing our exact `evaluateWitnessedDeed` SPOC!
- **State-Machine / Structured Encounter Resolution (*OStim* / *SexLab*):** Modeling intimate or high-stakes social encounters as declarative `SocialAction` pipelines with structured phases/checks (*Eligibility & Consent → Privacy Check → Skill/Attraction/Patience Resolution → Needs/Mood/Opinion/Conception Outcomes → Witness/Gossip Ripple*) prevents spaghetti scripts and keeps save files clean.
- **Granular Player/Campaign Controls:** Fertility mode (`off | simple_percent | cyclical`), autonomy toggles, privacy strictness, and content boundaries live as first-class config options.

### O.7 Adjacent Standouts (*Degrees of Lewdity*, *Strive for Power*, *Rune Factory 4*, *Wildermyth*, *Caves of Qud*, *Crusader Kings 3*)
- ***Degrees of Lewdity*:** Rich **part-time & recurring town jobs** (*farmhand, bartender, chef, waiter, dockworker, vendor, cleaner, performer, escort*) gated by skills/reputation/time-of-day; **weekday vs. weekend schedules** + weather/clothing appropriateness; **multi-sphere Fame/Notoriety** (separate reputation facets across town circles); and recurring financial debt/upkeep pressure.
- ***Strive for Power*:** Estate **room-unlock progression** (kitchens, workshops, training rooms, guest wings), **delegated steward/assistant NPCs** who train or supervise other residents, and multi-axis psychological meters (*fear, obedience, pride, devotion*).
- ***Rune Factory 4*:** Tightly legible **town daily schedules** + **seasonal festivals** (special social calendar events where townsfolk gather and romance/friendship bonuses spike) + monster taming into barn/farm helpers.
- ***Wildermyth*:** Emergent friendships, romances, and rivalries that grant **tactical combat synergies** when fighting near bonded allies (e.g., protective intercept, bonus accuracy/defense near a lover or rival — easily emitted as conditional `StatModifier` bundles via `Rule #19`!) and carry heroes into multi-generational legacies.
- ***Caves of Qud*:** Transactional **Oath / Water Ritual** bonds with notable NPCs that grant secrets, skills, and faction ripples, paired with severe global stigma if you betray an oath-bonded partner.
- ***Crusader Kings 3*:** **Timed, explainable `OpinionModifier` ledgers**, **Romance vs. Seduction** as distinct social goals (emotional soulmate vs. physical liaison), **Trait Compatibility Matrices** (matching/opposing facets passively shift opinion), and **Secrets + Weak/Strong Hooks** (turning witnessed taboos/affairs into reusable social leverage: favors, votes, discounts, recruitment, or blackmail).

### O.8 Note on *"Living Cave"*
Web search did not surface a single prominent romance/life-sim/adult RPG explicitly titled *"Living Cave"* (matches pointed to *Mudheim*'s "Living Cave" animated underground colony toggle, *HyperRogue*'s cellular-automata Living Cave land, *Vast: The Crystal Caverns*, and a short itch.io horror game *The Cave*). **Rule #7 check:** If you had a specific indie title, itch.io/F95/Patreon project, or translation in mind for *"Living Cave"*, drop its author/link or key mechanics and I will fold it directly into §O!

---

## P. Synthesis Matrix — External Patterns Mapped to Our Architecture

| Borrowed Pattern & Source | Target Tier (`Rule #16`) | Exact Integration Point in Our Part 3 Blueprints |
|---|---|---|
| **Clean SFW / Mature Engine Layering** (*WonderfulWhims* vs *WickedWhims*) | Tier 1 toggles + Tier 3 JSON | `rules.lifeSim` (`intimacyMode`, `fertilityMode`, `privacyMode`, `autonomyEnabled`) + opt-in `SocialAction` / `NeedDefinition` entries. Zero engine forks. |
| **Hearthstone + Policies + Territory Fertility Cap** (*Elin*) | Tier 1 `ColonySimulationState` + Tier 3 `policies.json` | Replaces complex N-P-K soil math in §L.3; `fertilityCap` boosted by Farmer residents, bed quality, and enacted policies. |
| **Dual `Job` + `Hobby` Resident Slots** (*Elin*) | Tier 1 `LaborProfileComponent` + Tier 3 `occupations.json` | Primary `jobTypeId` drives work hours; `hobbyId` drives off-hours `leisure` schedule blocks and secondary bonuses. |
| **Shipping Chest + Lodging/Tourism + Shopkeeper Delegation** (*Elona* / *Elin*) | Tier 1 `ColonySimulationState` + `utils/trade.ts` | Reuses existing `StockpileZone` + `Shop` + `ControllerLink` / resident roles; skill-scaled passive income via catch-up ticks. |
| **Stepped Courtship, Exclusivity & Jealousy** (*ORomance* / *CK3*) | Tier 1 `SocialGraphComponent` + Tier 3 `bond_types.json` | `BondSlotRecord.exclusivityRule` (`monogamous \| open \| cultural`); witnessed/gossiped breaches fire `evaluateWitnessedDeed` + timed jealousy/betrayal modifiers. |
| **Tag-Based Attraction & Impressions** (*Lilith's Throne* / *WickedWhims* / *CK3*) | Tier 1 `PreferencesComponent` + `computeDirectedOpinion` | `attractionTags` / `excludedAttractionTags` + facet compatibility matrix cleanly score romantic/social chemistry without hardcoded race checks. |
| **Spatial Privacy & Witness Modesty** (*RJW* / *WickedWhims* / *URR*) | Tier 1 `evaluateWitnessedDeed` SPOC (§K.4) | Add `isPrivateLocation(state, areaId, coord, participants)` check reusing `findCrimeWitnesses` LoS + room bounds. |
| **Deterministic Fertility & Inheritance Math** (*Lilith's Throne* / *Fertility Mode*) | Tier 1 `resolveReproductionAttempt` + Tier 2/3 JSON | `fertility` / `virility` as `StatModifier` targets (`Rule #17`, `<= 0` guarantees contraception) + `species_compatibility.json`. |
| **Secrets & Weak/Strong Hooks** (*CK3* / *URR*) | Tier 1 `gossip.system.ts` + `SocialGraphComponent` | Witnessed taboo deeds can produce a `SecretRecord`; discovering/holding one grants a `HookRecord` spendable as a DC bonus or forced compliance in `executeSocialAction`. |
| **Bond Tactical Synergies** (*Wildermyth* / *Qud*) | Tier 1 `SocialGraphComponent` + `Rule #19` bundles | Active bonds (`lover`, `friend`, `rival`, `oath_kin`) emit optional conditional `StatModifier`s (`sourcePath: "bond:<kind>/<targetId>"`) when fighting nearby. |
| **Opportunity-Cost Dates & Multi-Ending Flags** (*AwSW*) | Tier 1 `SocialAction` + `end_conditions.json` | Cooldowns + `patienceCost` + per-actor mood/momentum prevent gift-spam; relationship/world flags resolve character & global epilogues in `LegacySummaryDTO`. |
| **Notice-Board Jobs, Multi-Sphere Fame & Recurring Upkeep** (*Elona* / *DoL*) | Tier 1 Quest/Job Board + `MemoryComponent` | Repeatable skill-gated jobs (*delivery, farmhand, tavern shift, escort, street music*) + optional property taxes/rent + multi-tag reputation. |

---

## Q. Concrete Upgrades to Part 3 Blueprints (Surfaced by Part 4 Research)

Five high-leverage, low-complexity additions to fold into our Part 3 schemas before we cut milestones:

1. **Add `hobbyId` alongside `jobTypeId` on Residents (*Elin*):** One extra string field on `LaborProfileComponent` / `Occupation` gives every townie both a workday role and an evening leisure identity, making towns feel dramatically more alive in Utility AI + `ScheduleComponent`.
2. **Add Settlement `policies[]` & Scalar `fertilityCap` (*Elin*):** Adding `activePolicies: string[]` and a computed `fertilityCap` to homestead/settlement state gives players a crisp progression ladder (*Delegated Farming*, *Open for Business*, *Soil Enhancement*, *Automated Tax/Shipping*) without N-P-K tile simulation bloat.
3. **Add `isPrivateLocation` + `exclusivityRule` to §K.4 & `BondSlotRecord` (*WickedWhims* / *RJW* / *ORomance*):** Privacy checks reuse the exact LoS witness sweep we already have in `reputation.system.ts`, while `exclusivityRule` makes romance drama, jealousy, and cultural/religious norms (e.g., monastic vows vs. open polygamy) 100% data-driven.
4. **Add Lightweight `SecretRecord` & `HookRecord` (*CK3* / *URR*):** Witnessing a taboo deed or secret affair naturally creates a `SecretRecord` in gossip; confronting the actor converts it into a `Hook` (leverage for `SocialAction` checks, shop discounts, or faction intrigue).
5. **Explicit `rules.lifeSim` Content & Tone Profile (*WonderfulWhims* Split):** Formalize campaign-level opt-in profiles in `rules.lifeSim`:
   - `intimacyMode`: `'off' | 'romantic_fade' | 'systemic_intimacy'`
   - `fertilityMode`: `'off' | 'simple_percent' | 'cyclical'`
   - `privacyMode`: `'off' | 'standard' | 'strict'`
   - `autonomyMode`: `'player_only' | 'ambient_romance' | 'full_social_sim'`
   This keeps Classic, D&D 3.5e, and mature life-sim campaigns cleanly running on the **exact same Tier 1 engine** with zero code forks.

---

## R. Existing Settlement Substrate & The "Unify vs. Keep Orthogonal" Boundary Matrix

### R.1 Do We Already Have a Settlements System? (Yes — Across 3 Layers)
We already have a three-part settlement architecture in the codebase, and **a player Homestead should NOT be a new 4th system**—it should be a player-governed `MacroSiteRecord` whose loaded grid runs `ColonySimulationState`:

1. **Ring-2 Macro Settlements (`MacroSiteRecord` in `src/types/macro_world.types.ts` & `src/systems/macro/macro_world.system.ts`):**
   - Already tracks `id`, `name`, `archetype` (`'capital' | 'town' | 'fortress' | 'hamlet' | 'shrine' | 'ruin'`), `factionId`, `coord`, `boundAreaId`, `status` (`'intact' | 'raided' | 'burned' | 'abandoned'`), `prosperity` (0..100), `foodStock`, `garrison`, and `lastRaidTick`.
   - Already ticks seasonal food production/consumption, prosperity growth/decay, guard recruitment, rebuild rolls, overland caravans (`MacroCaravanRecord`), and faction warband raids (`MacroWarbandRecord`).
   - Already seeded by multi-century history in `legends_simulator.ts` (`population`, `foundedYear`, historical figures in `persistentEntities`).
2. **Macro-to-Micro Materializer (`src/systems/map/site_materializer.ts`):**
   - On chunk wake (`chunk_streaming.ts:472`) or area entry (`map.system.ts:366`), stamps macro settlement events (`site_raided`, `site_burned`, `site_rebuilt`, `caravan_delivered`) directly into the 3D tactical grid: burnt tiles, smoke fields, traumatized/scarred survivors (`addTimedThought`), custom-named relic items, and caravan merchants (`ShopComponent` + `restockShop`).
3. **Micro Colony & Labor Engine (`ColonySimulationState` in `src/types/colony.types.ts` & `src/systems/labor/*`):**
   - Already manages spatial `designations`, `stockpiles` (`StockpileZone`), atomic `reservations` (`job_blackboard.ts`), multi-step crafting `workshops` (`workshop.system.ts`), and `timedTerrainReverts` (`construction.system.ts`), driven by `labor.behavior.ts` + `LaborProfileComponent`.

**Key Architectural Insight:**
- Every town, hamlet, fortress, AND player homestead is a **`MacroSiteRecord`** at the macro level (so caravans can visit your homestead, raids can threaten it, and its `foodStock`/`prosperity`/`cohorts[]` tick in Ring 2 when you are away) and uses **`ColonySimulationState`** at the micro level when its chunk/area is loaded (stockpiles, farm plots, pastures, workshops, policies, resident jobs).
- Conversely, NPC towns use the **exact same primitives** as a player homestead—just owned by an NPC `factionId` instead of the player's household/faction!

---

### R.2 What to UNIFY (Preventing Redundant / Parallel Systems — `Rule #23`)

These related subsystems share the exact same underlying mechanics and **must be unified** rather than duplicated:

| Unified Spine | Systems Merged / Extended Under One Roof | Why Unifying Here Is Right |
|---|---|---|
| **1. Unified Settlement & Homestead Spine** (`MacroSiteRecord` + `ColonySimulationState`) | Ring-2 towns, Legends sites, `site_materializer.ts`, `ColonySimulationState` (stockpiles/workshops/designations), plus new Homestead Hearthstone/policies, Crop Plots, Pastures, and `UrbanPopulationCohort`s | Prevents a split "NPC Town vs. Player Base" architecture. A player homestead *is* a `MacroSiteRecord` (`archetype: 'homestead'` or `'hamlet'`, controlled by player/household) + `ColonySimulationState` on its bound area. Caravans, taxes, tourism, raids, and LOD catch-up work identically for both. |
| **2. Unified Spatial Zone & Designation Registry** (`ColonySimulationState`) | `StockpileZone`, `TileDesignation`, new `CropPlotState`, `PastureZone`, and room/place tags (`place:home`, `place:workplace`, `place:tavern`, `place:shrine`, `place:shop`, `place:guest_room`) | All of these are 3D spatial cell sets (`AreaId + (x,y,z)`) with tag filters and reservation leases on `job_blackboard.ts`. Keeping them in one spatial zone/designation registry lets `labor.behavior.ts` and `ScheduleComponent` query them through one index. |
| **3. Unified Witnessed-Deed & Consequence Pipeline** (`evaluateWitnessedDeed`) | `reputation.system.ts` (crime LoS + faction standing + disguise suspicion), `religion.system.ts` (deity favor + taboos), `invariant_track.system.ts` (vows/oaths), `gossip.system.ts` (rumors/secrets), and personal `SocialGraphComponent` reactions | Currently, committing an act requires separate hooks for crime reputation, deity taboos, vows, and thoughts. One `WitnessedDeed` event payload evaluated against witnesses' LoS, values, taboos, and bonds feeds all 5 downstream consumers in a single pass. |
| **4. Unified Thought & Mood Pipeline** (`thoughts.system.ts:addTimedThought`) | `personality.system.ts:recordThought` + `thoughts.system.ts:addTimedThought` | Fixes the existing split-brain bug where `recordThought` skips expiration, stacking, and `recalculateActorMood`. |
| **5. Unified Social Verb & Dialogue Consequence Executor** (`executeSocialAction`) | `social.system.ts` (`intimidate`, `persuade`, `feint`), `companion_commands.system.ts` (`recruit`), new courtship/gift/bond/handle-animal verbs, and `trigger/social_consequences.ts` | Every interpersonal action—whether triggered from the radial/verb menu, a dialogue node, or autonomous NPC Utility AI—executes the same declarative `SocialActionDefinition` schema. |
| **6. Unified Analytical Catch-Up Hook** (`chunk_catchup.ts`) | Existing thermal/fluid relaxation + new `applyActorScheduleCatchUp` + `applyCropPlotCatchUp` + passive shop/lodging/pasture yield catch-up | Already wired at the 3 exact wake boundaries (`chunk_streaming.ts`, `map.system.ts`, `world_time_skip.ts`). Piggybacking on that hook avoids any background per-turn polling of unloaded areas. |

---

### R.3 What to Keep ORTHOGONAL & Decoupled (Preventing Monolithic "God Systems")

Just as important, these domains solve **different problems at different cadences** and must remain **separate, orthogonal modules** communicating only via the 3 Coupling Backbones (`GameState.events`, ECS Components, or pure query helpers):

| Orthogonal Separation | Why They Must NOT Be Bundled Into One Monolith | Clean Interface Between Them |
|---|---|---|
| **1. `NeedsComponent` (Self-Homeostasis) $\neq$ `MemoryComponent` (Mood/Personality) $\neq$ `SocialGraphComponent` (Pairwise Bonds)** | An actor's hunger/rest/intimacy meters (`Needs`) are *unary physiological state*; their traits/facets/thoughts (`Memory`) are *unary psychological state*; their opinions/bonds toward Actor B (`SocialGraph`) are *sparse directed edges*. Bundling them into one giant `LifeSimComponent` would bloat every entity and break save sparsity. | `Needs` emits thoughts into `Memory` when meters hit thresholds; `SocialAction` reads `Memory.facets` + `Preferences` and writes edges into `SocialGraph`. |
| **2. `HouseholdRecord` (Domestic / Micro Unit) $\neq$ `Faction` (Political / Alignment Matrix) $\neq$ `NemesisHierarchy` (Command / Rivalry Pyramid)** | A family/homestead (`Household`: shared home, treasury, beds, kin/livestock) is orthogonal to political allegiance (`Faction`: town guard vs. bandits) and military rank/grudge ladders (`Nemesis`). Two spouses in one `Household` could even belong to different religions or hold secrets from their faction! | `HouseholdRecord` is a lightweight top-level table referencing member `EntityId`s; `getFactionRelation` remains the political hostility resolver. |
| **3. `ScheduleComponent` (Time-of-Day Anchor) $\neq$ `UtilityAI` (Turn-by-Turn Decision Scorer) $\neq$ `SchemeComponent` (Multi-Turn Mastermind Plot)** | A schedule is just a calendar preference (*"08:00–17:00: prefer `work` at `place:forge`"*). It must **not** hard-hijack actor control—if a fire breaks out, the actor is starving, or a villain `Scheme` triggers an ambush, `UtilityAI` naturally outscores the schedule consideration. And `SchemeComponent` remains a macro plot machine for masterminds, not a daily routine system. | `ScheduleComponent` simply supplies a `schedule_match` consideration score (`0..1`) and a target `placeTag` to `ai.system.ts` Utility AI. |
| **4. `PreferencesComponent` (Static / Slow-Shifting Taste Profile) $\neq$ `SocialGraphComponent` (Dynamic Pairwise History)** | What an actor likes (`tagAffinities: { 'job:smithing': +30, 'item:ale': +20 }`, `tabooTags`, `attractionTags`) is intrinsic to *them*; how they feel about *you* (`opinionModifiers`, `axes`, `bonds`) is pairwise history. Separating them avoids duplicating preference data across every relationship edge. | `computeDirectedOpinion(A, B)` and `executeSocialAction(A, B)` read `Preferences(A)` against `Tags(B)` on the fly. |
| **5. `LifeCycleComponent` (Biological Aging / Stage / Gestation) $\neq$ `SocialGraphComponent` (Romantic / Kinship Bonds)** | Constructs, undead, elementals, and wild beasts have life-cycle rules (or immortals with no aging) completely independent of social courtship; conversely, adoption, blood-oaths (*Qud* Water Ritual), and mentorship create `kin`/`ward` bonds in `SocialGraphComponent` without biological reproduction. | `resolveReproductionAttempt` queries both components, while each component works standalone without the other. |
| **6. Ring-2 `UrbanPopulationCohort` (Macro Demographic Buckets) $\neq$ Ring-1 ECS Entities (`GameState.entities`)** | Ring 2 runs inside `world_sim.worker.ts` on pure serializable JSON numbers (`count`, `foodStock`, `prosperity`). Stuffing full ECS components into Ring 2 cohorts would kill Web Worker throughput and blow up the 5 MB save budget. | Only `population_bridge.ts` (`promoteCohortMemberToEntity` / `demoteEntityToCohort`) crosses the boundary on chunk wake/evict. |
| **7. Console Mechanics (Tier 1) $\neq$ D&D 3.5e Ruleset Laws (Tier 2)** | Console owns `SocialGraph`, `Schedule`, `LifeCycle`, `ColonySimulationState`, and `UtilityAI`; the D&D 3.5e Cartridge owns Diplomacy/Handle Animal skill math, 5-step Attitude projection, PHB aging stat penalties, and Creature Type sapience/reproduction rules. | Connected strictly through `RulesetContract` hooks (`evaluateInterpersonalEligibility`, `projectAttitudeFromOpinion`, `resolveFriendlyFirePolicy`). |

---

## S. Locked Round-2 Architectural Decisions & Cartridge-Driven Blueprints

All 13 Round-2 questions are now resolved and locked into the following architectural contracts:

### S.1 Summary of Locked Round-2 Decisions
| # | Topic | Locked Decision |
|---|---|---|
| **1** | **Classic Showcase Campaign** | **`shroudgarde`** is the full playable Classic life-sim showcase; **`default`** gets minimal opt-in fixtures for fast automated tests. |
| **2** | **Opinion Model** | **Dual-layer:** Directed axes (`loyalty, fear, respect, debt, resentment, affection, attraction`, plus campaign-custom axes like `obedience`/`corruption`) **AND** a timed, explainable `OpinionModifier` ledger summing into a total opinion score. |
| **3** | **Romance, Antagonistic Intimacy & Exclusivity** | Separate `affection` (-100..100) and `attraction` (-100..100) axes enable all 4 quadrants (including high-attraction + negative-affection/high-resentment antagonistic intimacy / "hate sex", or high-affection + low-attraction platonic soulmates). **Monogamy is NOT enforced by default**; exclusivity is multi-dimensional and Cartridge/culture-conditioned (emotional vs. physical vs. outside-household/clan/culture). |
| **4** | **Tone & Intimacy Layering** | *WonderfulWhims*-style `rules.lifeSim` profile (`intimacyMode: 'off' \| 'romantic_fade' \| 'systemic_intimacy'`, `fertilityMode`, `privacyMode`, `autonomyMode`). |
| **5** | **Resident & Subordinate Agency (*Digimon World* / 3.5e Leadership)** | **Tiered Command Authority (`CommandAuthorityTier`)** computed by the Cartridge from social/hierarchical/stat metrics (e.g., 3.5e Leadership Cohorts/Followers, Dominated/Rebuked minions, Animal Companion vs. INT score, loyalty/obedience thresholds). Determines how granularly the player can command an NPC. |
| **6** | **Needs Breadth** | 6 canonical defaults + data-driven `NeedDefinition` JSON (add `intimacy`, `entertainment`, `purpose`; omit `nourishment`/`rest` for undead/constructs via species/type tags). |
| **7** | **Schedule Granularity** | Modulo-hour / interval (`everyHours`), `startHour..endHour` windows, diurnal phase aliases (`dawn`, `day`, `dusk`, `night`), and specific calendar day/festival overrides. |
| **8** | **Reproduction & Fertility Authority** | **Cartridge-controlled via `RulesetContract.resolveReproductionParams`**—species-specific fertility/gestation tables, parent-pair crossbreed modifiers, and `StatModifier` (`fertility`, `virility`) evaluation. |
| **9** | **Hybrid Offspring Matrix** | Declarative `species_compatibility.json` supporting **weighted multi-outcome tables** for `(parentA, parentB)` pairs (e.g., Father X + Mother Y $\rightarrow$ 50% X, 30% Y, 20% Hybrid Z with template overlays). Default when unspecified: same-species only. |
| **10** | **Declarative Settlement Profiles & DMG Demographics** | **Cartridge & Tier 3 `settlement_profiles.json` + `demographic_profiles.json`**: models D&D 3.5e DMG Table 5–2 (*Thorp* through *Metropolis*, `gpLimit`, `readyCash` formula, highest-level NPC rolls) alongside cultural/racial demographic distributions (e.g. *Dwarven Hold* vs. *Human Market Town* vs. *Elven Enclave*). |
| **11** | **Diegetic Morality, Secrets & Hooks** | **Strictly diegetic for the player** (felt through NPC dialogue, bark tone, shop prices, rumors, and guard/clergy reactions); explicit Standing/Secrets/Hooks inspector panel available in **Debug / Developer Overlay only**. |
| **12** | **Friendly-Fire Default & AI Package Reactions** | **Default ON (`aoe_only` + `line_of_fire`)** in D&D 3.5e (aligning breath weapons and projectiles with RAW). AI profiles gain explicit **`friendlyFireDisposition`** (`'careful' \| 'opportunistic' \| 'reckless'`) + witness/victim reaction hooks when hit by an ally. |
| **13** | **"Living Cave" Reference** | Identified as *HyperRogue*'s cellular-automata Living Caves; deferred/ignored for this track. |

---

### S.2 Deep-Dive Schemas for Newly Expanded Round-2 Mechanics

#### 1. The 4-Quadrant Interpersonal Matrix & Multi-Dimensional Exclusivity (Q3)
Because `affection` (-100..100), `attraction` (-100..100), `resentment` (0..100), `fear` (0..100), and `respect` (-100..100) are orthogonal in `DirectedSocialEdge.axes`:
- **Romantic Devotion:** `affection >= +50`, `attraction >= +50` (classic lovers / soulmates).
- **Platonic / Sworn Kinship:** `affection >= +60`, `attraction <= 15` (deep friendship, sworn sibling, Qud-style oath-kin).
- **Antagonistic Intimacy ("Hate Sex" / Obsessive Rivalry):** `attraction >= +50` combined with `affection <= -30` or `resentment >= +50` (or an active `rival` bond). Declarative `SocialActionDefinition.requires.axisBounds` can explicitly match `{ attraction: { min: 45 }, affection: { max: -20 } }` to unlock rival/antagonistic intimacy scenes and thoughts (`conflicted_passion`, `bitter_tryst`) without bespoke code!
- **Coercive / Dominance Dynamics (Opt-in per campaign):** `fear >= +50` or `obedience >= +50` with low `affection`.

**Multi-Dimensional Exclusivity Contract (`ExclusivityPolicy`):**
Instead of a hardcoded monogamy check, `BondSlotRecord` and culture/deity definitions use declarative breach rules evaluated by `RulesetContract.evaluateBondExclusivityBreach?`:
```ts
export type ExclusivityDimension = 'emotional' | 'physical';
export type ExclusivityScope =
  | 'none'                  // open / polyamorous by default
  | 'strict_dyad'           // only with the bonded partner
  | 'within_household'      // permitted among members of the same HouseholdRecord / harem / polycule
  | 'within_clan_or_faction'// permitted within same clan/faction tag
  | 'within_culture'        // permitted with actors sharing culture tag
  | 'rank_asymmetric';      // permitted if actor holds higher hierarchy/leadership rank

export interface ExclusivityClause {
  readonly dimension: ExclusivityDimension;        // e.g. 'emotional' ('romance' category) vs 'physical' ('intimacy' category)
  readonly allowedScope: ExclusivityScope;
  readonly breachSeverity: number;                 // 0..100 (feeds evaluateWitnessedDeed -> jealousyMod / secret / hook)
  readonly exceptionTags?: ReadonlyArray<string>;  // e.g. ['festival:rite_of_spring', 'deity_tenet:sacred_hospitality']
}
```
- A culture or bond can forbid **emotional** courtship outside a dyad (`dimension: 'emotional', allowedScope: 'strict_dyad'`) while permitting **physical** intimacy within a household/clan (`dimension: 'physical', allowedScope: 'within_household'`), or default to `allowedScope: 'none'` (zero enforced monogamy unless a specific bond/vow adds a clause).

---

#### 2. *Digimon World* / D&D 3.5e Leadership Tiered Command Authority (Q5)
Every subordinate, resident, or companion has a dynamic **`CommandAuthorityProfile`** evaluated via `RulesetContract.resolveCommandAuthority(state, leaderId, targetId)`:
```ts
export type CommandGranularityTier =
  | 'none'                // Autonomous friendly NPC: cannot be assigned jobs or orders
  | 'broad_delegation'    // Tier 1 (e.g. basic resident / low-INT beast / mild loyalty): can only set Home Zone / Pasture or general Role
  | 'schedule_and_policy' // Tier 2 (e.g. 3.5e Leadership Follower / Homestead Resident / INT >= 3): can assign Job + Hobby, work priorities, and tactical stance (follow/hold/passive)
  | 'tactical_directive'  // Tier 3 (e.g. 3.5e Leadership Cohort / Animal Companion with trained tricks / high loyalty): can issue specific target focus, spell/item usage rules, and specific workshop/room assignments
  | 'direct_control';     // Tier 4 (e.g. Dominated / Mind-linked / Fanatical devotion + high INT): full direct action/job override
```
- **D&D 3.5e Cartridge Resolver:**
  - Checks relationship/feat provenance (`leadership:cohort`, `leadership:follower`, `class:druid/animal_companion`, `familiar`, `rebuked_undead`, `hireling_contract`).
  - Modulates by **Intelligence (`INT`)** and **Handle Animal known tricks** (*Digimon World* feel: an `INT 1–2` animal only accepts commands matching its trained tricks or basic instincts, whereas an `INT 14` Leadership Cohort or an Awakened beast unlocks full `tactical_directive` / Custom-GX tactical scripting!).
  - Modulates by `loyalty` / `obedience` / `moodTier` (a furious or low-loyalty follower may refuse direct overrides or drop a tier until appeased!).

---

#### 3. Cartridge-Driven Fertility & Weighted Cross-Species Inheritance (Q8 & Q9)
`RulesetContract.resolveReproductionParams?(state, parentAId, parentBId)` returns the effective conception probability, gestation duration, birth mode (`'live' | 'egg'`), and offspring template weights by querying Tier 3 `species_compatibility.json`:
```ts
export interface OffspringOutcomeEntry {
  readonly weight: number;                         // relative probability weight (e.g. 50, 30, 20)
  readonly baseTemplateSelector: 'mother' | 'father' | string; // explicit template/race ID or inherit from parent
  readonly appliedTemplateIds?: ReadonlyArray<string>;         // Rule #18 composable templates (e.g. ['half_dragon_red', 'fiendish'])
  readonly inheritedTraitPoolTags?: ReadonlyArray<string>;
}

export interface SpeciesCompatibilityRule {
  readonly id: string;
  readonly parentATagsAll: ReadonlyArray<string>;  // e.g. ['race:human'] or ['type:dragon']
  readonly parentBTagsAll: ReadonlyArray<string>;  // e.g. ['race:elf'] or ['type:humanoid']
  readonly bidirectional: boolean;                 // if false, A = sire / B = carrier
  readonly baseConceptionChancePercent: number;
  readonly gestationDays: number;
  readonly birthMode: 'live' | 'egg';
  readonly litterSizeDice: string;                 // e.g. '1d1', '1d3'
  readonly outcomes: ReadonlyArray<OffspringOutcomeEntry>;
}
```
- **Default Fallback:** If no rule in `species_compatibility.json` matches `(A, B)`, reproduction is only eligible when `speciesId(A) === speciesId(B)`, using that species' own `StageTable` (`gestationDays`, `birthMode`, `outcomes: [{ weight: 100, baseTemplateSelector: 'mother' }]`).

---

#### 4. Declarative Settlement Categories & Cultural Demographic Profiles (Q10)
To model both **D&D 3.5e DMG Table 5–2** and rich cultural/racial sites (*Dwarven Hold*, *Human Market Town*, *Elven Enclave*, *Goblin Warren*), we split settlement generation into two orthogonal Tier 3 registries assigned on `MacroSiteRecord`:
1. **`settlement_categories.json` (Scale & Economy — DMG Table 5–2):**
   ```ts
   export interface SettlementCategoryDefinition {
     readonly id: string;                          // 'thorp' | 'hamlet' | 'village' | 'small_town' | 'large_town' | 'small_city' | 'large_city' | 'metropolis'
     readonly minAdultPopulation: number;          // e.g. 20..80 (thorp), 901..2000 (small_town), 25001+ (metropolis)
     readonly maxAdultPopulation: number;
     readonly nonAdultMultiplier: number;          // DMG 1.5x..2.0x for juvenile/elder cohorts
     readonly gpLimitInBaseUnits: number;          // DMG GP Limit (40 gp -> 100,000 gp) capping shop item availability
     readonly readyCashFormulaDivisor: number;     // DMG formula: (gpLimit / 2) * (adultPop / 10) = total liquid merchant gold!
     readonly garrisonRatio: number;               // DMG: ~1% full-time guards + 5% militia
   }
   ```
2. **`demographic_profiles.json` (Cultural / Racial & Occupational Mix):**
   ```ts
   export interface DemographicProfileDefinition {
     readonly id: string;                          // e.g. 'dwarven_stronghold', 'human_border_town', 'elven_forest_haven', 'cosmopolitan_port'
     readonly speciesWeights: ReadonlyArray<{ readonly speciesId: string; readonly weight: number }>;
     readonly stageWeights: ReadonlyArray<{ readonly stageId: string; readonly weight: number }>;
     readonly occupationWeights: ReadonlyArray<{ readonly occupationId: string; readonly weight: number }>;
     readonly highestLevelNpcTable?: ReadonlyArray<{ readonly classId: string; readonly dice: string; readonly modifier: number }>; // DMG Table 5-3 community leaders!
     readonly defaultExclusivityClauses?: ReadonlyArray<ExclusivityClause>;
     readonly culturalTabooTags?: ReadonlyArray<string>;
   }
   ```
- **Downstream Payoff:** `utils/trade.ts` and `shop.system.ts` can read the settlement's `gpLimitInBaseUnits` and `readyCash` pool directly from its `MacroSiteRecord` category, making D&D 3.5e town economies 100% authentic to the DMG!

---

#### 5. AI Friendly-Fire Dispositions & Ally-Hit Reactions (Q12)
- **`AIBehaviorEntry` / `AIComponent` addition:**
  - `friendlyFireDisposition?: 'careful' | 'opportunistic' | 'reckless'` (default `'careful'` for intelligent allies/townsfolk; `'opportunistic'` casts/fires if enemy value > ally harm weight in Utility AI; `'reckless'` for berserkers, chaotic beasts, or fanatics).
- **Victim & Witness Reaction Hook:**
  - When `canAttackHarmTarget` allows an attack that damages an ally/neutral, `reputation.system.ts` / `evaluateWitnessedDeed` emits an `'act:friendly_fire'` deed:
    - Shifts the victim's `DirectedSocialEdge` (`resentment` up, `loyalty` down, timed `OpinionModifier: 'hit_by_friendly_fire'`), triggers an in-world bark (*"Watch your aim!"*), and—if repeated or lethal—flips attitude or breaks `CommandGranularityTier` compliance!

---

# Part 5 — Composable Procedural Dialogue & Universal NPC Interaction Engine

> Comparative research on character-composed dialogue systems (*Solasta: Crown of the Magister*, *Wizardry 8*, *Elona+* / *Elin*, *Wildermyth*, *Ultima Ratio Regum*, Valve's *Contextual Query / Fuzzy Pattern Matching*, and *Tracery* grammars) and the deterministic programmatic architecture for talking to **any** actor in the world—synthesizing dynamic dialogue trees and actor-composed lines from their full makeup (`race`, `class`, `occupation/hobby`, `personality facets/values`, `alignment`, `moodTier`, `schedule`, `SocialGraph` bonds/opinion/axes, `factionStanding`, `ReligionComponent`, and `language.system.ts`).

---

## T. External Precedents & Procedural Dialogue Techniques

### T.1 How Leading Games & Engines Compose Character-Driven Dialogue

1. ***Solasta: Crown of the Magister* — Additive Personality Flags & Tag-Weighted Voice Selection:**
   - **Mechanism:** Every character is built out of composable blocks (**Ancestry + Class + Background + Alignment**). Background and Alignment each contribute **Personality Flags** (*Formal, Slang/Casual, Cynicism, Altruism, Greed, Pragmatism, Lawfulness, Authority, Caution, Violence, Kindness, Egoism*).
   - **Strong vs. Weak Flag Stacking:** Picking the same flag from both Background and Alignment doubles its weight into a **Strong Flag**, making that register/voice dominate how lines are phrased without rewriting the quest graph.
   - **Lesson & Pitfall to Fix:** In *Solasta*, conversations sometimes auto-picked the speaker with the highest personality-flag match rather than the highest Persuasion/Intimidate skill modifier, frustrating players. **Our Rule:** The *speaker's makeup* selects the **phrasing, tone, and available conversational avenues**, while the actual *skill check resolution* always uses the active ruleset's canonical skill/ability math (`executeSocialAction`).

2. ***Wizardry 8* — Orthogonal Personality Voice Archetypes & Contextual State Barks:**
   - **Mechanism:** Separates **Voice/Persona Archetype** (*Rake/Coquette, Loner/Cranky, Coward/Nervous, Psycho/Erratic, Saint/Polite, Brute/Rough, Scholar/Intellectual, Soldier/Professional*) from Race and Class—so a tiny Faerie or a scholarly Wizard can have a gruff, cynical, or devout register.
   - **Reactive State Triggers:** Pools are indexed by situational triggers (entering dark/wet biomes, low HP, poison/curse, critical hits, resting at camp, ally death) and inter-party trait clashes.

3. ***Elona+* & *Elin* — Universal Dynamic Hub Dialogue for Every NPC:**
   - **Mechanism:** You can press `Talk` on **any** non-hostile NPC in the world—even a procedurally spawned townie or livestock—and the engine dynamically synthesizes a hub menu from the NPC's live state and relationship tier:
     - *Greeting / Impression header:* reflects current **Affinity / Impress**, time of day, and mood.
     - *Dynamic options:* `"Let's Talk"` (CHA/Negotiation check $\rightarrow$ raises/lowers affinity, costs interest/patience), `"Rumors"` (draws from `rumorPool`), `"Give Gift"`, `"Trade"` (if merchant or high affinity), `"Ask for Job / Quest"`, `"Recruit / Invite"`, `"Flirt / Propose / Spend the Night"` (unlocked at affinity/schedule thresholds), `"Companion / Resident Directives"` (if subordinate).

4. **Elan Ruskin (Valve GDC 2012) — Contextual Query & Fuzzy Pattern Matching (*Left 4 Dead* / *Dota 2*):**
   - **Mechanism:** The gold-standard programmatic dialogue selection algorithm. Instead of nested `if/else` trees:
     1. Assemble a flat **Context Fact Bag** for the turn (`speaker.*`, `listener.*`, `relation.*`, `world.*`, `topic.*`).
     2. Query a flat registry of **Dialogue Line Rules**, where each rule has a list of **Criterion Predicates** (e.g., `speaker.tag == 'race:dwarf'`, `speaker.facet.greed >= 70`, `relation.opinion <= -20`, `world.phase == 'night'`, `topic == 'greeting'`).
     3. **Specificity Scoring (Special-to-General Fallback):** Any rule where *all* required criteria pass receives a score equal to its **matched criterion count + priority weights**. The engine picks from the highest-scoring tier (weighted by deterministic RNG + anti-repetition cooldowns), automatically cascading down to general fallbacks if no hyper-specific line matches!
     4. **Write-Back Memory:** Selecting a rule can write a memory fact (`timesTalked`, `lastTopic`, `OpinionModifier`) so the NPC doesn't repeat the same introductory line twice.

5. ***Wildermyth* & Kate Compton's *Tracery* — Composable Grammar Slots & Role/Trait Selectors:**
   - **Mechanism:** Rather than writing 10,000 monolithic full-sentence strings, lines are authored as **hybrid templates with grammar sub-slots** (`"{greeting_clause} {body_clause} {closing_honorific}"`), where each sub-slot expands recursively using the speaker's tags!
   - *Example:*
     - `{greeting_clause}` matches `speaker:race:dwarf + relation:friendly` $\rightarrow$ *"By Moradin's beard,"*
     - `{body_clause}` matches `speaker:occupation:blacksmith + world:phase:day` $\rightarrow$ *"the forge is running hot today—what do you need hammered out?"*
     - `{closing_honorific}` matches `speaker:register:formal + listener:class:cleric` $\rightarrow$ *"revered one."* or `relation:antagonistic_attraction` $\rightarrow$ *"you insufferable menace."*

---

### T.2 Existing Codebase Substrate We Should Unify With (`Rule #23`)

Inspecting `src/systems/dialogue.system.ts`, `src/actions/dialogue.actions.ts`, `src/systems/language.system.ts`, and `src/systems/nemesis/nemesis_presentation.ts` reveals that we **already have four half-connected pieces**:
1. **`resolveDialogueTree(state, treeId, npcEntityId)` (`dialogue.system.ts:19`):** Already intercepts `COMPANION_ORDERS_DIALOGUE_ID` (`__companion_orders__`) to synthesize a dynamic `DialogueTree` on the fly, while falling back to `"They have nothing to say."` (`dialogue.system.ts:44`) if an NPC has no static `dialogueId`!
2. **`getEntityBarks(state, entityId, barkType)` (`nemesis_presentation.ts:13`):** Already pools strings from `state.campaign.tagRegistry[tag].barks[barkType]` and `traitRegistry[trait].barks[barkType]`!
3. **`processSelectDialogueOptionIntent` / `processAskAboutIntent` / `processGossipIntent` (`dialogue.actions.ts:34,185,260`):** Already handles dynamic node types (`'trade'`, `'inject_rumor'`, `'ask_about'`, `'gossip'`), `DEFAULT_DEFLECTION_LINES`, and trigger consequences!
4. **`evaluateActorDialogueComprehension` & `obfuscateDialogueText` (`language.system.ts:234,255`):** Already checks shared languages, *Tongues*, *Comprehend Languages*, *Speak with Animals/Plants/Dead*, and *Telepathy*, and deterministically ciphers uncomprehended speech using per-language phonetic profiles (`elven`, `dwarven`, `orc`, `draconic`, `animal_speech`, etc.)!

**What's Missing:**
- Any NPC without a hand-authored `dialogueId` currently says `"They have nothing to say."`
- Authored static dialogue trees cannot automatically inject universal social verbs (`executeSocialAction`: *Chat, Flirt, Intimidate, Bluff, Gift, Ask About, Rumors, Recruit, Directives*) alongside quest nodes.
- `getEntityBarks` only checks flat tag/trait lists without Ruskin-style multi-criterion specificity scoring (`race + class + occupation + facet + alignment + mood + opinion + bond + weather/time`) or Tracery/Wildermyth slot composition.

---

### T.3 Architectural Blueprint: The Two-Stage Universal Dialogue & Expression Engine

To keep responsibilities orthogonal (`§R.3`), we split procedural dialogue into **two clean, deterministic stages** inside `src/systems/dialogue/`:

```text
Player triggers Talk (or Social Verb) on ANY Actor
  │
  ▼
[Stage 1: Dynamic Dialogue Tree Topology Synthesizer] (resolveDialogueTree)
  ├─ Merge authored static DialogueTree nodes (if actor has a quest/scripted dialogueId)
  ├─ Inject Universal Hub Options gated by live context:
  │    ├─ Social Actions (from social_actions.json: Chat, Compliment, Insult, Bluff, Intimidate, Flirt, Confess, Gift, Spend the Night...)
  │    ├─ Information & Intrigue (Ask About [knowledge topics], Share/Hear Rumor [rumorPool], Confront with Secret / Use Hook)
  │    ├─ Services & Economy (Trade [if merchant or high affinity], Request Notice-Board Task / Hire)
  │    └─ Subordinate & Homestead Directives (gated by CommandGranularityTier: Stance, Focus Target, Job + Hobby, Home/Work Place)
  │
  ▼
[Stage 2: Ruskin Context-Query + Slot-Grammar Line Composer] (composeProceduralDialogueLine)
  ├─ 1. Build DialogueContextFactBag (Speaker Makeup + Listener Makeup + Pairwise Social Edge + Environment)
  ├─ 2. Score candidate DialogueSnippetRules in dialogue_pools.json via Ruskin Fuzzy Specificity Scoring
  ├─ 3. Expand sub-slots ({greeting}, {body}, {tone_modifier}, {honorific}, {topic}) from highest-scoring pools
  ├─ 4. Pass through evaluateActorDialogueComprehension & obfuscateDialogueText (language.system.ts)
  └─ 5. Return final rendered text (+ optional non-English translation gloss / diegetic body-language cue!)
```

---

#### Stage 1: Universal Hub Tree Synthesis (`__procedural_hub__` + Static Tree Merging)
In `src/systems/dialogue.system.ts:resolveDialogueTree`:
- **Never return `"They have nothing to say."` for an actor again** (unless they are dead/unconscious).
- If an NPC has no static `dialogueId` (or uses `__procedural_hub__`), synthesize a full interactive `DialogueTree` on the fly.
- If an NPC *does* have a bespoke quest/story `dialogueId`, render their authored `root` node and **append a `[Social & Personal...]` / `[Orders & Homestead...]` hub branch** (unless the authored node sets `suppressProceduralHub: true` for a dramatic cutscene).
- **Non-Speaking Creatures (*Animals, Beasts, Plants*):**
  - If `evaluateActorDialogueComprehension` reports the creature speaks `animal_speech` or `plant_speech` and the player lacks *Speak with Animals/Plants*, the hub presents **non-verbal social actions** (*Offer Food, Soothe / Wild Empathy, Handle Animal Trick, Intimidate*) while rendering the creature's vocalizations through `animal_speech` phonetic cipher + diegetic body-language cues (*"The wolf lowers its ears and sniffs your outstretched hand cautiously."*).
  - The moment the player casts *Speak with Animals* (`lang:speak_creature_type:animal`), the exact same wolf's procedural dialogue pool resolves into intelligible speech shaped by its `PreferencesComponent`, `NeedsComponent` (`nourishment`), and `SocialGraph` axes!

---

#### Stage 2: The Composable Actor Makeup & Ruskin Context Fact Bag
Every actor automatically projects their building blocks into a `DialogueContextFactBag`:

| Makeup Block | Source Component / System | Example Fact Predicates Projected |
|---|---|---|
| **Ancestry / Creature Type / Subtypes** | `Race`, `TemplateComponent`, `TagsComponent` | `speaker:race:dwarf`, `speaker:type:dragon`, `speaker:subtype:fire` |
| **Class / Initiator / Spellcaster / Vows** | `DnD35EntityData.tracks`, `InvariantTrackComponent` | `speaker:class:cleric`, `speaker:class:crusader`, `speaker:vow:poverty` |
| **Occupation & Hobby** | `LaborProfileComponent` (`jobTypeId`, `hobbyId`) | `speaker:job:blacksmith`, `speaker:hobby:gardening` |
| **Alignment & Deity / Religion** | `TagsComponent`, `ReligionComponent` | `speaker:alignment:LG`, `speaker:deity:pelor`, `relation:same_deity`, `relation:heretic` |
| **Personality Facets & Core Values** | `MemoryComponent.facets` & `values` | `speaker:facet_high:greed`, `speaker:facet_low:cowardice`, `speaker:value:honor` |
| **Likes, Dislikes & Taboos** | `PreferencesComponent` | `speaker:likes:item:ale`, `listener:violates_taboo` |
| **Vocal Register (*Solasta / Wiz8*)** | Derived from facets/occupation or explicit tag | `speaker:register:formal`, `speaker:register:slang`, `speaker:register:scholarly`, `speaker:register:gruff` |
| **Physiological Needs & Mood Tier** | `NeedsComponent`, `MemoryComponent.moodTier` | `speaker:mood:miserable`, `speaker:need_low:nourishment`, `speaker:need_low:rest` |
| **Active Schedule & Place** | `ScheduleComponent`, area/room tags | `world:activity:work`, `world:activity:leisure`, `world:place:tavern`, `world:phase:night`, `world:weather:rain` |
| **4-Quadrant Relationship & Bonds** | `SocialGraphComponent` (`computeDirectedOpinion`) | `relation:tier:hostile..helpful`, `relation:quadrant:antagonistic_attraction`, `relation:bond:spouse`, `relation:bond:rival`, `relation:has_hook` |
| **Command Authority & Patience** | `CommandGranularityTier`, conversational patience | `relation:authority:schedule_and_policy`, `speaker:patience_low` |

---

#### Schema: Declarative `DialogueSnippetRule` & Grammar Pools (`dialogue_pools.json`)
```ts
export type DialogueIntentCategory =
  | 'greeting'
  | 'farewell'
  | 'small_talk_success'
  | 'small_talk_failure'
  | 'intimidate_react_success'
  | 'intimidate_react_failure'
  | 'persuade_react_success'
  | 'persuade_react_failure'
  | 'bluff_react_success'
  | 'bluff_react_failure'
  | 'flirt_react_devoted'
  | 'flirt_react_antagonistic'   // 4-quadrant: high attraction + negative affection / rival!
  | 'flirt_react_rejected'
  | 'gift_react_loved'
  | 'gift_react_liked'
  | 'gift_react_disliked'
  | 'rumor_lead_in'
  | 'deflection_unknown_topic'
  | 'secret_confronted_comply'
  | 'secret_confronted_defy'
  | 'patience_exhausted'
  | 'friendly_fire_bark'
  | 'command_ack'
  | 'command_refuse_low_loyalty';

export interface DialogueCriterion {
  /** Fact tag or metric path, e.g. 'speaker:race:dwarf', 'speaker:facet:greed', 'relation:opinion', 'relation:axes.attraction' */
  readonly key: string;
  readonly op: 'has_tag' | 'not_tag' | 'gte' | 'lte' | 'eq' | 'in_range';
  readonly value?: string | number | readonly [number, number] | undefined;
  /** Optional Solasta-style weight boost if this criterion matches (default 10 per required criterion). */
  readonly specificityWeight?: number | undefined;
}

export interface DialogueSnippetRule {
  readonly id: string;
  readonly category: DialogueIntentCategory | string; // open string for sub-slots like 'slot:opening_salutation'
  /** All criteria in `allOf` must match for the rule to be eligible. */
  readonly allOf: ReadonlyArray<DialogueCriterion>;
  /** Optional bonus criteria that add specificity score if present without disqualifying if absent (Solasta strong/weak flag blending!). */
  readonly scoreBoostIf?: ReadonlyArray<DialogueCriterion> | undefined;
  /** Template strings supporting recursive {slot:*} expansion and variable tokens ({listener.name}, {speaker.deity}, {world.settlement}). */
  readonly templates: ReadonlyArray<string>;
  readonly cooldownTurns?: number | undefined;
}
```

#### How the Algorithm Works in Practice (Example Trace)
Suppose the player talks to **Bram**, a **Dwarven Blacksmith** (`race:dwarf`, `job:blacksmith`, `deity:moradin`, `facet:greed = 25`, `facet:loyalty = 80`, `register:gruff`), during his **evening tavern leisure block** (`place:tavern`, `activity:leisure`), where Bram has **high attraction (`+65`) but negative affection (`-35`, `bond:rival`)** toward the player:
1. **Greeting Node:**
   - The engine queries `category: 'greeting'`.
   - It expands `{slot:salutation} {slot:context_remark} {slot:attitude_closer}`:
     - `{slot:salutation}` matches `speaker:race:dwarf + place:tavern` (specificity 20) $\rightarrow$ *"Bram takes a slow pull from his tankard and eyes you over the foam."*
     - `{slot:context_remark}` matches `speaker:job:blacksmith + activity:leisure` (specificity 20) $\rightarrow$ *"My hammer's hung up for the night, so don't ask me to mend a notched blade."*
     - `{slot:attitude_closer}` matches `relation:quadrant:antagonistic_attraction + bond:rival` (specificity 35) $\rightarrow$ *"...Though I suppose you didn't walk over here just to talk about iron, did you, trouble?"*
2. **Player Selects `[Flirt / Taunt]` (`executeSocialAction`):**
   - Evaluates the `flirt` `SocialActionDefinition` (CHA / Diplomacy or Bluff check vs Bram's resistance facet, modified by Bram's `PreferencesComponent.attractionTags` + `+65` attraction).
   - Because `affection < -20` and `attraction >= 45`, the outcome routes to `category: 'flirt_react_antagonistic'`, pulling a line tailored to his `register:gruff` + `bond:rival` makeup, shifting `attraction` and `opinionModifiers`, and deducting `patienceCost`!
3. **Language Integration:**
   - If Bram instead spoke **Dwarven** (`primaryLanguage: 'dwarven'`) and the player didn't know Dwarven, `evaluateActorDialogueComprehension` keeps the third-person diegetic action text (*"Bram takes a slow pull from his tankard..."*) in plain English while passing only the quoted speech (`"..."`) through `obfuscateDialogueText(..., 'dwarven')`—so body language remains readable while spoken words cipher into Dwarven phonetics!

---

### T.4 Future-Proof Seam for Optional LLM Enhancement (`DialogueLineProvider` Interface)
By routing all procedural line assembly through a single pure interface:
```ts
export interface DialogueCompositionRequest {
  readonly category: DialogueIntentCategory | string;
  readonly facts: DialogueContextFactBag;
  readonly seed: number;
  readonly outcomeSummary?: string | undefined;
}
```
100% of our game logic, skill rolls, relationship mutations, language ciphering, and tests run synchronously on the **deterministic Ruskin + Tracery programmatic composer** (`ProgrammaticDialogueComposer`). If we ever want an optional LLM polish layer later, it simply implements an async wrapper over `DialogueCompositionRequest` using the exact same `DialogueContextFactBag` and `language.system.ts` quoted-speech cipher hook—zero architectural rework required.

---

### T.5 Where This Fits in `docs/MILESTONES.md`
This slots naturally into **Phase 54 (Milestone 205)** right alongside `executeSocialAction` and `SocialActionDefinition`:
- `getEntityBarks` (`nemesis_presentation.ts`) and `DEFAULT_DEFLECTION_LINES` (`dialogue.actions.ts`) unify into the new Ruskin + Slot-Grammar composer (`Rule #23` consolidation!), so combat/nemesis barks, friendly-fire barks, townie greetings, and full interactive social conversations all draw from one unified character-makeup dialogue engine.

---

## Next step
Both `docs/dnd35e/POST_M200_FIVE_PILLARS_RESEARCH.md` (now with **Part 5 / `§T`**) and `docs/MILESTONES.md` are updated. Let me know if you'd like me to fold the Part 5 tasks explicitly into **Milestone 205** in `docs/MILESTONES.md` as well!
