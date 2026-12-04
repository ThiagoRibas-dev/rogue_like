# Milestone 211 — Implementation Plan (*Digimon World* / D&D 3.5e Leadership Tiered Command Authority, Handle Animal & Ride Mount Training, Gambit Scripting & Homestead Management UI)

> **Phase 2 Status:** Updated with Full D&D 3.5e SRD **Handle Animal** (12 Tricks, 7 General Purposes, Wounded `+2` DC, Non-Animal `INT 1–2` `+5` DC, Druid/Ranger `+4` Companion Link vs. Purchased/Tamed Beasts, Untrained CHA Check for Domestic Handle/Push) & **Ride** (War-Trained vs. Non-War Mount Control in Battle DC 20 / Unconscious Control DC 50, Fight with Warhorse DC 10, Spur Mount DC 15 with exponential `1, 2, 4, 8...` damage, Cover DC 15 / Attack from Cover DC 60, Fast Mount/Dismount DC 20, Bareback `-5`, Military Saddle `+2`, Ill-Suited `-5`, Handle Animal 5-rank `+2` Synergy) — Awaiting Explicit User Approval before Phase 3 Coding (`AGENTS.md` §1).

---

## 1. Phase 2 Planning Checklist (`AGENTS.md` §1)

- [x] **Re-Evaluate Generalizations Against Concrete Design** (Section 2)
- [x] **SPOC & Reuse Table (with Step-1 SPOC scheduling & Old-Brain Eviction)** (Section 3)
- [x] **Declarative Purity & Canonical Schema Audit ("New Content Mod" Litmus Test)** (Section 4)
- [x] **Cascading Effects & Dependency Check (`lint:arch`, Exhaustive Switches, SSOT)** (Section 5)
- [x] **Authentic Live-Pipeline Test Strategy (`Rule #22`)** (Section 6)
- [x] **Task-Specific Planning Considerations *(Self-Extending)*** (Section 7)
- [x] **Concrete File-by-File Implementation Design & Code Snippets** (Section 8)

---

## 2. Re-Evaluating Generalizations Against Concrete Design

With concrete TypeScript interfaces, Zod schemas, and call flows drafted, we re-verify every Console vs. Cartridge generalization decision—including the distinction between **tamed/purchased beasts** vs. **class-feature animal companions/special mounts/familiars**, and **Handle Animal** vs. **Ride** command gating:

1. **Declarative Multi-Domain `CommandAuthorityMatrixConfig` (`battle` | `work` | `schedule` | `mount`):**
   - **Why it holds up at the code level:** Instead of hardcoding conditions in `.ts`, Tier 1 defines a pure data-driven matrix schema (`CommandAuthorityMatrixConfig`) with ordered rule rows per domain (`battle`, `work`, `schedule`, plus `mount`), a declarative **Trick Catalog (`tricks`)**, a declarative **General Purpose Package Catalog (`generalPurposes`)**, and a declarative **Mount Task Catalog (`mountTasks`)**.
   - **Tamed / Bought Beasts vs. Animal Companions / Special Mounts / Familiars (Authentic SRD Distinction):**
     - **Class-Feature `animal_companion` (Druid/Ranger):** Grants its master the SRD **Link (Ex)** benefits (`+4` circumstance bonus on `Handle Animal` and `Wild Empathy` checks regarding that companion; handling is a **Free** action instead of a Move action; pushing is a **Move** action instead of a Full-Round action; plus `bonusTricks` = `1..7` that don't require training time and don't count against the `3 * INT` cap).
     - **Tamed (`tamed_beast`), Bought (`purchased_beast` / `domestic_beast`), or Reared (`reared_beast`) Creatures (`INT 1–2`):**
       - Have **0 `bonusTricks`** (strictly capped at `3` tricks at `INT 1`, or `6` tricks at `INT 2`).
       - Receive **no `+4` Link bonus** and use standard action costs (Move action to Handle a known trick, Full-Round action to Push an unknown trick).
       - Can be trained in individual tricks (`Teach Trick`, DC 15 or 20) OR trained in one **General Purpose** package (`combat_riding`, `fighting`, `guarding`, `heavy_labor`, `hunting`, `performance`, `riding`) which pre-populates its package tricks (requiring `INT >= 2` if the package has `> 3` tricks, per SRD!).
       - Warhorses and riding dogs tagged `war_trained` / `generalPurpose: 'combat_riding'` start with the `combat_riding` package (`attack`, `come`, `defend`, `down`, `guard`, `heel`) pre-trained!
   - **SRD Handle Animal Modifiers & Edge Cases Built into the Resolver:**
     - **12 Canonical SRD Tricks:**
       - `attack` (DC 20; `attack_unnatural` counts as 2 trick slots to target undead/aberrations/constructs/oozes!), `come` (DC 15), `defend` (DC 20), `down` (DC 15 — without `down`, an animal engaged in combat refuses to switch back to `passive` until combat ends!), `fetch` (DC 15), `guard` (DC 20), `heel` (DC 15), `perform` (DC 15), `seek` (DC 15), `stay` (DC 15), `track` (DC 20 — requires `trait:scent`), `work` (DC 15 — unlocks `work: 'broad_delegation'` for heavy labor/pulling).
     - **7 Canonical SRD General Purposes (Exclusive 1 active purpose per animal, replaceable by upgrading/retraining):**
       - `combat_riding` (DC 20, 6 tricks: `attack`, `come`, `defend`, `down`, `guard`, `heel`; requires `INT >= 2`),
       - `fighting` (DC 20, 3 tricks: `attack`, `down`, `stay`),
       - `guarding` (DC 20, 4 tricks: `attack`, `defend`, `down`, `guard`; requires `INT >= 2`),
       - `heavy_labor` (DC 15, 2 tricks: `come`, `work`),
       - `hunting` (DC 20, 6 tricks: `attack`, `down`, `fetch`, `heel`, `seek`, `track`; requires `INT >= 2`),
       - `performance` (DC 15, 5 tricks: `come`, `fetch`, `heel`, `perform`, `stay`; requires `INT >= 2`),
       - `riding` (DC 15, 3 tricks: `come`, `heel`, `stay` — upgradeable to `combat_riding` at DC 20!).
     - **Wounded Penalty (`+2` DC):** If the animal has `hp < maxHp`, any `nonlethalDamage > 0`, or any ability damage/drain, the DC to `Handle` (base 10 -> 12) or `Push` (base 25 -> 27) increases by `+2`!
     - **Non-Animal `INT 1–2` (`+5` DC) & Epic Creature Handling:** If a creature has `INT 1–2` and is not `type:animal` (e.g. Magical Beast or Vermin with `INT 1–2`), all Handle Animal DCs increase by `+5` (or follow Epic `40 + HD` / `50 + HD` training DCs when `INT === 0` or epic training applies), and accelerated training time modifiers (`+25` for 1 month, `+50` for 1 day, `+75` for 1 hour, `+100` for 1 minute) are supported as a declarative parameter!
     - **Untrained Charisma Check Rule:** A character with `0` ranks in `Handle Animal` **cannot** Teach, Train, or Rear an animal, **but CAN** make an untrained **Charisma check (`d20 + chaMod`, plus `+4` if Druid/Ranger handling their own companion)** to `Handle` (DC 10) or `Push` (DC 25) a domestic animal (`domestic_beast` / `purchased_beast` / `mount`) or their own class-feature `animal_companion`!
2. **D&D 3.5e Ride Skill Mount Command & Tactical Ability Gating (`mount` domain):**
   - **Why it holds up at the code level:** When a companion/beast is designated as a mount (`tags` includes `'mount'` or `generalPurpose` is `'riding'` / `'combat_riding'`), issuing mounted combat commands and riding maneuvers is gated by **Ride (DEX, with 5+ ranks Handle Animal granting `+2` synergy, Animal Affinity `+2`, Bareback `-5`, Ill-suited mount `-5`, Military Saddle `+2` to stay in saddle)**:
     - **War-Trained vs. Non-War Mount in Battle (`Control Mount in Battle` DC 20 / `Unconscious Control` DC 50):**
       - If the mount does **not** have `combat_riding` purpose (and is not `war_trained` / `special_mount`), commanding it in combat requires a **DC 20 Ride check** (`control_mount_in_battle`, Move action — or **DC 50 Unconscious Control** as a Free action; if the DC 50 check fails, it falls back to DC 20 as a Move action; if DC 20 fails, the mount/rider cannot act offensively that round). Warhorses, warponies, and `combat_riding`-trained mounts skip this check automatically!
     - **`Fight with Warhorse` (DC 10, Free action):** Directing a war-trained (`combat_riding`) mount to attack in battle while the rider also attacks normally requires a **DC 10 Ride check** (`fight_with_warhorse`).
     - **`Guide with Knees` (DC 5, Free action):** Checked when fighting two-handed / two-weapon / bow while mounted.
     - **`Spur Mount` (DC 15, Move action):** Increases the mount's speed by `+10 ft` (`+2` tiles) for 1 round, dealing **`1` point of damage on consecutive round 1, doubling each consecutive round (`1, 2, 4, 8...`)** tracked via `ControllerLinkComponent.consecutiveSpurRounds`!
     - **`Cover` (DC 15, No action) & Epic `Attack from Cover` (DC 60, No action):** Grants `+4` cover AC bonus from the mount (`cover` blocks rider attacks/spells unless the rider hits **DC 60 `Attack from Cover`**!).
     - **`Fast Mount or Dismount` (DC 20, Free action if move action available; max 1 size category larger; falls back to Move action on failure)**, **`Stay in Saddle` (DC 5)**, **`Soft Fall` (DC 15, negates 1d6 fall damage)**, **`Leap` (DC 15, uses `min(rider Ride mod, mount Jump mod)`)**, and Epic **`Stand on Mount` (DC 40)**.

3. **Companion Gambit System (`CompanionGambitRule[]` on `ControllerLinkComponent`):**
   - Unlocked when `domains.battle` is `'tactical_directive'` or `'direct_control'` (e.g., Cohorts, Familiars, Special Mounts with `INT >= 6`, or Awakened/high-INT loyal companions).
   - Evaluates up to `MAX_COMPANION_GAMBIT_SLOTS = 5` ordered `{ id, enabled, when, threshold?, then }` rules top-to-bottom at the start of the companion's turn.

4. **Homestead Resident & Policy Board Modal (`UIMode.Homestead`, `IntentType.ToggleHomestead`, Hotkeys `O` & `P`):**
   - Exposes all 4 domains (`Battle`, `Work`, `Schedule`, `Mount`) per resident/companion/beast, including **General Purpose & Trick Training** for tamed/bought beasts and companions, **Ride Mount Actions**, **Gambit Builder** for `tactical_directive+` allies, **Occupation/Hobby/Bed assignment** for `schedule_and_policy+` residents, **Policies & Treasury**, **Crops & Pastures**, and **Leadership & Authority Matrix**.

---

## 3. SPOC & Reuse Table

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| :--- | :--- | :--- | :--- |
| **`ControllerLinkComponent` Safe Cloning & Mutation (Step 1)** | **Create** `updateControllerLink(state, entityId, patch)` in `src/systems/companion_commands.system.ts` | `setCompanionStance`, `assignCompanionCommandTarget`, `setCompanionGambits`, `trainAnimalCompanionTrick`, `trainAnimalGeneralPurpose`, `pushAnimalCompanionOrder`, `executeRideMountAction`, `sanitizeCompanionControllerLink` (`companion_targeting.ts`), `upsertLinkedServantActor` (`companions.ts`) | **Evicts 4 fragmented manual reconstructions** that previously dropped `role` and `assignedZoneId` whenever stance or target changed. |
| **Domain-Scoped Command Authority Matrix Evaluator (`battle`, `work`, `schedule`, `mount`) (Step 1)** | **Create** `evaluateCommandAuthorityMatrix`, `resolveActorCommandAuthorityProfile`, and `resolveActorCommandAuthority` in `src/systems/companion_commands.system.ts` + `RulesetContract.resolveCommandAuthority` / `resolveCommandAuthorityProfile` | `getValidCompanionVerbsForTarget`, `buildCompanionOrdersDialogueTree`, `setCompanionStance`, `assignCompanionCommandTarget`, `processCompanionVerbIntent`, `settlement.system.ts` resident assignment SPOCs, `procedural_dialogue.ts`, `HomesteadModal.tsx`, `DnD35eSheetCompanionsTab.tsx` | Prevents scattered loyalty/INT/trick/ride checks across UI, dialogue, and AI systems. |
| **Gambit Target & Action Evaluation (Step 1)** | **Extend** `resolveAITarget` & **create** `evaluateCompanionGambits` in `src/ai/companion_targeting.ts` (invoked from `src/systems/ai.system.ts` & `companion_targeting.ts`) | `processAITurn` (`ai.system.ts`), `resolveAITarget` (`companion_targeting.ts`) | Ensures Gambit target selection (`focus_weakest_enemy`, `focus_caster_or_ranged`, `focus_leader_attacker`) and defensive overrides (`retreat_to_leader`, `hold_and_defend`, ability usage) execute through the existing companion AI pipeline. |
| **D&D 3.5e Leadership, Handle Animal (12 Tricks + 7 General Purposes + Handle/Push/Rear) & Ride Mount Resolver (Step 2)** | **Create** `src/rulesets/dnd35e/command_authority.ts` (`computeLeadershipScoreBreakdown`, `resolveLeadershipCohortAndFollowers`, `resolveDnD35eCommandAuthorityProfile`, `handleAnimalCommandCheck`, `pushAnimalCompanionOrder`, `trainAnimalCompanionTrick`, `trainAnimalGeneralPurpose`, `executeRideMountTask`) & **extend** `src/rulesets/dnd35e/companions.ts` (`bindFollowerEntityToMaster`, `bindTamedOrPurchasedBeastToMaster`) | `dnd35e_ruleset.ts`, `DnD35UIAdapter.getLeaderAuthoritySummary`, `DnD35eSheetCompanionsTab.tsx`, `companion_commands.system.ts`, `HomesteadModal.tsx` | Centralizes all SRD Handle Animal DCs (`+2` wounded, `+5` non-animal `INT 1–2`, `+4` Druid/Ranger companion link, untrained CHA fallback for domestic/companion handle/push, `attack_unnatural` 2-slot rule, `down` requirement to break off combat) and Ride DCs (`+2` Handle Animal 5-rank synergy, `-5` bareback, `-5` ill-suited, `+2` military saddle, exponential Spur Mount damage). |
| **Resident Occupation, Hobby, Priority & Home Bed Assignment (Step 3)** | **Extend** `src/systems/labor/settlement.system.ts` (`collectAreaSettlementResidents`, `listAreaAvailableBeds`, `assignResidentOccupation`, `assignResidentHobby`, `updateResidentJobPriority`, `bindResidentHomeBed`) | `HomesteadModal.tsx`, `settlement_hubs.ts` (`__hearthstone__`), `social_consequences.ts` | Reuses `ScheduleComponent.boundPlaces['place:home']`, `resolveBedQualityAtEntity`, `resolveActorBedQualityMultiplier`, and `LaborProfileComponent` (`occupationId`, `hobbyId`, `priorities`) with authority-tier enforcement (`domains.work` & `domains.schedule`). |

---

## 4. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative Schema / JSON Mechanism | Passes "New Content Mod" Litmus Test? |
| :--- | :--- | :--- | :--- |
| **Assigning Authority Tiers (`none` .. `direct_control`) per Domain (`battle`, `work`, `schedule`, `mount`)** | Hardcoding `if (tag === 'cohort') return 'tactical_directive'; if (int <= 2) return 'broad_delegation';` in `.ts` | Declarative `CommandAuthorityMatrixConfig` with per-domain rule tables (`battle`, `work`, `schedule`, `mount`) matching `provenanceTagsAny`, `minInt`, `maxInt`, `minLoyalty`, `allowedMoodTiers`, `requiresTrainedTricks`, overridable in `campaign.rules.commandAuthorityMatrix`. | **Yes** — Campaign authors can tune INT/loyalty thresholds or add new provenance tags in JSON without touching `.ts`. |
| **Handle Animal 12 Tricks & 7 General Purposes (`INT 1–2` Tamed Beasts & Companions)** | Hardcoding trick names or general purpose bundles inside UI switch statements | Declarative `CommandTrickDefinition` table (`id`, `name`, `trainDc`, `slotCost`, `requiresTrait`, `unlocksStances`, `unlocksVerbs`, `unlocksFocusTarget`, `unlocksAllCreatureTypes`, `requiresToBreakOffCombat`, `unlocksWorkDelegation`) and `GeneralPurposeTrainingPackage` table (`id`, `name`, `trainDc`, `trainingWeeks`, `trickIds`, `upgradeFromPurposeId`, `upgradeWeeks`) in `CommandAuthorityMatrixConfig` + `public/data/rulesets/dnd35e/skills/handle_animal.json`. | **Yes** — Adding a new trick or general purpose package in JSON automatically populates training UI, slot-cost validation (`3 * INT + bonusTricks`), and unlocked command verbs/stances. |
| **Ride Skill Mount Tasks & Modifiers** | Hardcoding Ride DCs inline in combat code | Declarative `MountRideTaskDefinition` table (`id`, `name`, `dc`, `actionCost`, `requiresWarTrainedOrCheck`, `epic`) in `CommandAuthorityMatrixConfig.mountTasks` + `public/data/rulesets/dnd35e/skills/ride.json` (which already declares `synergyFromSkills: ["handle_animal"]` for the automatic `+2` synergy at 5+ ranks!). | **Yes** — All Ride tasks (`guide_with_knees`, `stay_in_saddle`, `fight_with_warhorse`, `cover`, `soft_fall`, `leap`, `spur_mount`, `control_mount_in_battle`, `fast_mount_dismount`, `stand_on_mount`, `unconscious_control`, `attack_from_cover`) are data-driven in `ride.json` and `leadership.constants.ts`. |
| **D&D 3.5e Leadership Score Modifiers** | Hardcoding `if (hasItem('crown_of_command')) score += 4` | Standard D&D 3.5e `StatModifier` target `'leadership_score'` resolved via `resolveTypedModifiersWithBreakdown` + M208 Fame/Infamy & M210 Stronghold channels. | **Yes** — Any feat, item, template, or buff JSON can grant `{ "target": "leadership_score", "type": "competence", "value": 2 }`. |
| **Opening Console Modals from Dialogue (`__hearthstone__` -> `HomesteadModal`)** | Special-casing `if (optionId === 'open_homestead')` in `dialogue.actions.ts` | Declarative dialogue consequence `{ type: 'open_ui_modal', modalMode: 'homestead' }` in `src/schemas/dialogue.schema.ts` and `src/systems/trigger/consequence_registry.ts`. | **Yes** — Any dialogue node in any campaign JSON can open a Console modal declaratively. |

---

## 5. Cascading Effects & Dependency Check

1. **Downward Dependency Rules (`lint:arch`):**
   - `src/types/command_authority.types.ts` and `src/constants/command_authority.constants.ts` live at the bottom layer (`types/` & `constants/`) with zero upward imports.
   - `src/systems/companion_commands.system.ts` imports `getActiveRuleset` from `src/rulesets/registry.ts`, never importing directly from `src/rulesets/dnd35e/*`.
   - `src/rendering/ui/modals/HomesteadModal.tsx` imports only from Tier 1 and queries Cartridge UI metadata strictly through `getActiveCartridgeUI(state)?.adapter`.
2. **Exhaustive `IntentType` & `UIMode` Switches:**
   - Adding `UIMode.Homestead = 'homestead'` and `IntentType.ToggleHomestead = 'ToggleHomestead'` updates all 14 switch/registration sites (`game-state.types.ts`, `intent.enum.ts`, `ui.intents.ts`, `intent.union.ts`, `core.actions.ts`, `action.registry.ts`, `dnd35e_turn_budget.ts` ×2, `command_catalog.ts`, `modal_input.ts`, `shortcut_input.ts`, `hud_dock.ui.ts`, `HudRoot.tsx`, `HelpModal.tsx`, `AppUiRoot.tsx`).
3. **Enriching `public/data/rulesets/dnd35e/skills/handle_animal.json` and `public/data/rulesets/dnd35e/skills/ride.json`:**
   - Validated by `scripts/run-validator.ts` against `DnD35SkillSchema`. Adding the full SRD task list to `handle_animal.json` (`handle_animal_trick` DC 10, `push_animal` DC 25, `teach_animal_trick` DC 15, `train_general_purpose` DC 20, `rear_wild_animal` DC 15) and `ride.json` (`guide_with_knees` DC 5, `stay_in_saddle` DC 5, `fight_with_warhorse` DC 10, `cover` DC 15, `soft_fall` DC 15, `leap` DC 15, `spur_mount` DC 15, `control_mount_in_battle` DC 20, `fast_mount_dismount` DC 20, `stand_on_mount` DC 40, `unconscious_control` DC 50, `attack_from_cover` DC 60) conforms 100% to `SkillActionSpecSchema`.

---

## 6. Authentic Live-Pipeline Test Strategy (`Rule #22`)

In `tests/ai/command_authority_homestead_ui.test.tsx`, we will verify through real gameplay entry points:

1. **D&D 3.5e Leadership Feat, Score Breakdown & DMG Cohort/Follower Table:**
   - Create a character via `applyCharacterCreationToPlayer`, level up to Level 6+ via `applyLevelUpToActor` taking `leadership`, and verify live Leadership score calculation (Level + CHA mod + M208 Fame/Infamy + M210 Stronghold `+2` + Familiar/Companion `-2` cohort penalty + `'leadership_score'` `StatModifier`), Cohort ECL cap (`masterLevel - 2`), and Level 1–6 Follower slot enforcement.
2. **Tamed / Purchased Beasts vs. Druid/Ranger Animal Companions & Full SRD Handle Animal Rules:**
   - Bind a **tamed/purchased beast** (`INT 2`, `tags: ['tamed_beast']`, `bonusTricks: 0`, max `6` tricks) vs. a **Druid's animal companion** (`INT 2`, `tags: ['animal_companion']`, `+4` Link bonus, `bonusTricks >= 1`, free-action handling).
   - Verify **General Purpose training** (`trainAnimalGeneralPurpose`):
     - An `INT 1` creature (`maxTricks: 3`) can learn `fighting` (3 tricks: `attack`, `down`, `stay`, DC 20) or `heavy_labor` (2 tricks: `come`, `work`, DC 15), but **cannot** learn `combat_riding` (6 tricks) or `guarding` (4 tricks) because SRD requires `INT >= 2` for packages with `> 3` tricks!
     - An `INT 2` beast trained in `riding` (`come`, `heel`, `stay`, DC 15) can be **upgraded** to `combat_riding` (`attack`, `come`, `defend`, `down`, `guard`, `heel`, DC 20), replacing its previous purpose and tricks!
   - Verify **Trick Gating & Special SRD Rules**:
     - Without the `down` trick, an animal engaged in `'aggressive'` combat refuses an order to back down to `'passive'` unless pushed (`Push Animal` DC 25)!
     - Standard `attack` (1 trick slot) allows targeting natural foes (humanoids, monstrous humanoids, giants, animals), whereas ordering an animal to focus-target an **unnatural creature** (`type:undead`, `type:aberration`, `type:construct`, `type:ooze`) requires either the 2-slot `attack_unnatural` training OR a `Push Animal` (DC 25) check!
     - `track` (DC 20) requires the animal to possess `trait:scent`.
     - Wounded animals (`hp < maxHp`) increase `Handle` (DC 10 -> 12) and `Push` (DC 25 -> 27) DCs by `+2`; non-animal `INT 1–2` creatures (e.g. Magical Beast) increase all Handle Animal DCs by `+5`.
     - Untrained handlers (`0` ranks in `Handle Animal`) cannot Teach/Train tricks, but CAN use a **Charisma check** to `Handle` or `Push` a domestic beast or their own class-feature companion!
3. **D&D 3.5e Ride Skill Mount Gating & Maneuvers:**
   - Verify `5+` ranks in `Handle Animal` automatically grants the `+2` Ride synergy bonus (and `Animal Affinity` grants `+2` to both).
   - Verify **War-Trained vs. Non-War Mount in Battle**: a non-war mount (`generalPurpose: 'riding'`) requires `control_mount_in_battle` (Ride DC 20, or DC 50 `unconscious_control` for free action) to accept combat control, whereas a warhorse / `combat_riding` mount skips DC 20 and unlocks `fight_with_warhorse` (DC 10).
   - Verify **`Spur Mount` (DC 15)**: grants `+10 ft` speed for 1 round and inflicts exponential damage (`1` HP on round 1, `2` HP on consecutive round 2, `4` HP on consecutive round 3).
   - Verify **Bareback (`-5`)**, **Ill-Suited Mount (`-5`)**, **Military Saddle (`+2` stay in saddle)**, and **`Cover` (DC 15) / `Attack from Cover` (DC 60)**.
4. **5-Tier Authority Matrix, Custom-GX Gambits & Homestead Resident Board UI (Preact SSR):**
   - Verify `dominated` / `rebuked_undead` (`direct_control`), `leadership:cohort` / `familiar` (`tactical_directive` with live 5-slot `When -> Then` Gambit execution in `processAITurn`), `leadership:follower` / `resident` (`schedule_and_policy`), and loyalty/mood compliance degradation.
   - Render `<HomesteadModal />` and `<DnD35eSheetCompanionsTab />` via Preact SSR and verify Occupation, Hobby, Home Bed quality binding, General Purpose / Trick training controls, Ride maneuvers, Gambit builder, and Policy/Crop/Pasture tabs.

---

## 7. Task-Specific Planning Considerations *(Self-Extending)*

1. **Preserving 100% Green Parity on Existing 669 Tests (`tests/ai/companion_commands.test.ts`):**
   - Druid/Ranger class-feature companions spawned by `syncActorCompanionsAndFamiliars` start with `generalPurpose: 'combat_riding'` and starter tricks (`['attack', 'come', 'defend', 'down', 'guard', 'heel']`), plus their bonus trick slot(s) (`attack_unnatural` at Tier 1+ so existing combat tests against crypt undead work seamlessly!).
   - Tamed, purchased, or wild-reared beasts spawned or bound via `bindTamedOrPurchasedBeastToMaster` start ONLY with their explicitly trained tricks/purpose (e.g., `[]` for freshly tamed wild animals, `['come', 'heel', 'stay']` for a bought riding horse, or `combat_riding` for a warhorse/riding dog), strictly enforcing every Handle Animal and Ride check!
   - Unhydrated Console test fixtures (entities with `ControllerLinkComponent` but no `DnD35EntityData` in `state.dnd35eRegistry`) fall back to intelligent Console baseline (`intScore = 10`) so generic Console tests pass with zero fixture changes.
2. **Enforcing `attack_unnatural` (2 Trick Slots) vs. Standard `attack` (1 Trick Slot):**
   - Standard `attack` (DC 20, 1 trick slot) allows attacking humanoids, monstrous humanoids, giants, fey, magical beasts, or animals.
   - If the player orders an `INT 1–2` animal to `assignCompanionCommandTarget` on an unnatural foe (`type:undead`, `type:aberration`, `type:construct`, `type:ooze`, `type:outsider`, `type:elemental`), the resolver checks if `trainedTricks` includes `'attack_unnatural'` (which costs `2` trick slots, DC 20) OR if the animal is currently pushed (`pushedUntilTurn > currentTurn`). If neither, it prompts/requires `Push Animal` (DC 25)!
3. **Enforcing the `down` Trick Requirement to Break Off Combat:**
   - Per SRD: *"Down (DC 15): The animal breaks off from combat or otherwise backs down. An animal that doesn't know this trick continues to fight until it must flee or its opponent is defeated."*
   - When an `INT 1–2` animal is currently in `'aggressive'` stance (or actively engaged with a visible hostile) and the player orders `'passive'` (`order_follow`), if the animal lacks the `'down'` trick (and is not pushed), it refuses to break off combat until `'down'` is learned or `Push Animal` (DC 25) succeeds!
4. **Tracking `Spur Mount` Consecutive Rounds & Mount Equipment Modifiers:**
   - `ControllerLinkComponent` tracks optional `generalPurpose?: string`, `consecutiveSpurRounds?: number`, `lastSpurTurn?: number`, `mountSaddleKind?: 'none' | 'riding' | 'military'`, and `activeMountCoverMode?: 'none' | 'cover' | 'attack_from_cover'`.
   - Each consecutive round `spur_mount` succeeds, `consecutiveSpurRounds` increments (`1, 2, 3...`) and deals `2^(consecutiveSpurRounds - 1)` damage (`1, 2, 4, 8...`) to the mount while granting `+10 ft` speed for 1 round! Skipping a round resets `consecutiveSpurRounds` to `0`.

---

## 8. Concrete File-by-File Implementation Design & Code Snippets

### Step 1: Tier 1 Authority Matrix, Handle Animal Trick/Purpose, Ride Task & Gambit Types (`src/types/command_authority.types.ts`, `src/constants/command_authority.constants.ts`, `src/types/components/actor_components.types.ts`)
- **`src/types/command_authority.types.ts` (New):**
  - `CommandGranularityTier = 'none' | 'broad_delegation' | 'schedule_and_policy' | 'tactical_directive' | 'direct_control'`
  - `CommandAuthorityDomain = 'battle' | 'work' | 'schedule' | 'mount'`
  - `CommandTrickId = 'attack' | 'attack_unnatural' | 'come' | 'defend' | 'down' | 'fetch' | 'guard' | 'heel' | 'perform' | 'seek' | 'stay' | 'track' | 'work'`
  - `AnimalGeneralPurposeId = 'combat_riding' | 'fighting' | 'guarding' | 'heavy_labor' | 'hunting' | 'performance' | 'riding'`
  - `MountRideTaskId = 'guide_with_knees' | 'stay_in_saddle' | 'fight_with_warhorse' | 'cover' | 'soft_fall' | 'leap' | 'spur_mount' | 'control_mount_in_battle' | 'fast_mount_dismount' | 'stand_on_mount' | 'unconscious_control' | 'attack_from_cover'`
  - `CommandTrickDefinition`: `{ id, name, trainDc, slotCost, requiresTrait?, unlocksStances?, unlocksVerbs?, unlocksFocusTarget?, unlocksAllCreatureTypes?, requiresToBreakOffCombat?, unlocksWorkDelegation? }`
  - `GeneralPurposeTrainingPackage`: `{ id, name, trainDc, trainingWeeks, trickIds, minIntRequired, upgradeFromPurposeId?, upgradeWeeks? }`
  - `MountRideTaskDefinition`: `{ id, name, dc, actionCost, description, bypassedIfWarTrained?, epic? }`
  - `CompanionGambitRule`: `{ id, enabled, when: GambitConditionId, threshold?, then: GambitActionId }`
  - `CommandAuthorityMatrixConfig`, `CommandAuthorityFactContext`, `CommandAuthorityProfile`, `UILeaderAuthoritySummary`.
- **`src/types/components/actor_components.types.ts` (`ControllerLinkComponent`):**
  - Add optional serializable fields:
    - `readonly trainedTricks?: ReadonlyArray<string> | undefined;`
    - `readonly generalPurpose?: string | undefined;`
    - `readonly gambits?: ReadonlyArray<CompanionGambitRule> | undefined;`
    - `readonly pushedUntilTurn?: number | undefined;`
    - `readonly isMountedByController?: boolean | undefined;`
    - `readonly mountSaddleKind?: 'none' | 'riding' | 'military' | undefined;`
    - `readonly consecutiveSpurRounds?: number | undefined;`
    - `readonly lastSpurTurn?: number | undefined;`
    - `readonly activeMountCoverMode?: 'none' | 'cover' | 'attack_from_cover' | undefined;`

### Step 2: Consolidate `updateControllerLink` SPOC, Matrix Evaluator & Tier-Gated Companion Commands (`src/systems/companion_commands.system.ts`, `src/ai/companion_targeting.ts`, `src/systems/ai.system.ts`)
- **`updateControllerLink(state, entityId, patch)`:** Preserves all existing `ControllerLinkComponent` fields (`role`, `assignedZoneId`, `trainedTricks`, `generalPurpose`, `gambits`, `pushedUntilTurn`, `isMountedByController`, `mountSaddleKind`, `consecutiveSpurRounds`, `lastSpurTurn`, `activeMountCoverMode`, `stance`, `commandTargetId`, `followDistance`, `leashRadius`, `shareInitiative`, `expirationTurn`).
- **Route all 4 existing sites** (`setCompanionStance`, `assignCompanionCommandTarget`, `sanitizeCompanionControllerLink`, `upsertLinkedServantActor`) through `updateControllerLink`.
- **Gate Companion Orders & Enforce SRD Beast Rules:**
  - `setCompanionStance`: checks `profile.allowedStances.includes(stance)`; if transitioning away from `'aggressive'` while hostiles are present and `profile.requiresDownTrickToDisengage` is true (an `INT 1–2` beast without the `'down'` trick and not currently pushed), logs an authentic SRD refusal message (`"<Name> does not know the 'Down' trick and refuses to break off from combat unless Pushed (DC 25)!"`).
  - `assignCompanionCommandTarget`: checks `profile.canFocusTarget`; if the target is an unnatural creature (`type:undead`, `type:aberration`, `type:construct`, `type:ooze`, `type:outsider`, `type:elemental`) and `profile.requiresUnnaturalAttackTrick` is true (`INT 1–2` beast with `'attack'` but without `'attack_unnatural'` and not pushed), logs `"<Name> hesitates before the unnatural creature! Requires 'Attack Unnatural Creatures' (2 tricks) or Push Animal (DC 25)."` and blocks unless pushed!
  - `buildCompanionOrdersDialogueTree`: dynamically presents available stances, focus target, `[Handle / Push Animal (DC 25)]`, `[Train Trick / General Purpose...]`, `[Mount / Ride Maneuvers...]`, and `[Configure Tactical Gambits...]` according to the companion's resolved `CommandAuthorityProfile`.

### Step 3: D&D 3.5e Leadership, Handle Animal & Ride Resolver (`src/rulesets/dnd35e/constants/leadership.constants.ts`, `src/rulesets/dnd35e/command_authority.ts`, `src/rulesets/dnd35e/companions.ts`, `public/data/rulesets/dnd35e/skills/handle_animal.json`, `public/data/rulesets/dnd35e/skills/ride.json`, `public/data/rulesets/dnd35e/feats/leadership.json`)
- **`src/rulesets/dnd35e/constants/leadership.constants.ts` (New):**
  - `DMG_LEADERSHIP_TABLE` (Scores `1..25+` -> Cohort Max Level & Level 1–6 Followers).
  - `SRD_HANDLE_ANIMAL_TRICKS` (all 12 tricks + `attack_unnatural` 2-slot upgrade, with exact SRD DCs 15/20, `track` requiring `trait:scent`, `down` required to disengage, `work` unlocking labor delegation).
  - `SRD_ANIMAL_GENERAL_PURPOSES` (all 7 packages: `combat_riding` DC 20, `fighting` DC 20, `guarding` DC 20, `heavy_labor` DC 15, `hunting` DC 20, `performance` DC 15, `riding` DC 15 with 3-week DC 20 upgrade path to `combat_riding`).
  - `SRD_RIDE_MOUNT_TASKS` (all 12 tasks: `guide_with_knees` DC 5, `stay_in_saddle` DC 5, `fight_with_warhorse` DC 10, `cover` DC 15, `soft_fall` DC 15, `leap` DC 15, `spur_mount` DC 15, `control_mount_in_battle` DC 20, `fast_mount_dismount` DC 20, `stand_on_mount` DC 40, `unconscious_control` DC 50, `attack_from_cover` DC 60).
  - `DND35E_COMMAND_AUTHORITY_MATRIX`: declarative multi-domain rules for `battle`, `work`, `schedule`, and `mount`.
- **`src/rulesets/dnd35e/command_authority.ts` (New):**
  - `computeLeadershipScoreBreakdown(state, leaderId)` & `resolveLeadershipCohortAndFollowers(state, leaderId)`.
  - `computeHandleAnimalCheckContext(state, leaderId, targetId)`:
    - Computes whether `targetId` is the leader's class-feature `animal_companion` (`isClassAnimalCompanion`: grants `+4` Link bonus, Free-action handle / Move-action push, and `bonusTricks`) vs. a tamed/bought/reared beast (`0` bonus tricks, Move-action handle / Full-Round push).
    - Checks `ranks > 0` in `handle_animal`; if `ranks === 0`, `canTeachOrTrain = false`, while `canHandleOrPush = isDomesticOrClassCompanion` using raw `chaMod` (+ `+4` if class companion)!
    - Computes target DC modifiers: `+2` if wounded (`hp < maxHp` or nonlethal/ability damage), `+5` if `INT 1–2` non-animal (`type !== 'animal'`), or Epic DC (`40 + HD` magical beast, `50 + HD` vermin, `60 + HD` other) + optional accelerated training time modifier (`+25` 1 month, `+50` 1 day, `+75` 1 hour, `+100` 1 minute).
    - Computes used trick slots (`sum(trick.slotCost)`) vs. `maxTrickSlots = intScore * 3 + bonusTricks`.
  - `handleAnimalKnownTrickCheck(state, leaderId, targetId, trickId)` (Base DC 10 + wounded/non-animal modifiers).
  - `pushAnimalCompanionOrder(state, leaderId, targetId)` (Base DC 25 + wounded/non-animal modifiers; grants `pushedUntilTurn` allowing untrained tricks and unnatural-target attacks for the encounter).
  - `trainAnimalCompanionTrick(state, leaderId, targetId, trickId, options?: { isBonusTrick?: boolean; acceleratedTimeMod?: 0 | 25 | 50 | 75 | 100 })`: validates trained skill (`ranks > 0` unless bonus trick), `trait:scent` for `track`, and `usedSlots + slotCost <= maxTrickSlots`, rolls `d20 + modifier >= dc`, and appends `trickId` to `trainedTricks`.
  - `trainAnimalGeneralPurpose(state, leaderId, targetId, purposeId, options?: { acceleratedTimeMod?: 0 | 25 | 50 | 75 | 100 })`: validates `intScore >= pkg.minIntRequired` (`INT >= 2` for packages with `> 3` tricks), rolls `d20 + modifier >= dc`, sets `generalPurpose: purposeId`, and replaces package tricks cleanly (preserving any extra individual/bonus tricks that still fit within `maxTrickSlots`).
  - `computeRideCheckModifier(state, riderId, mountId, taskId)`:
    - Reads rider's DAG-resolved `ride` skill total (which already includes the `+2` synergy when `handle_animal` ranks >= 5 and `Animal Affinity` `+2`).
    - Applies `-5` if `mountSaddleKind === 'none'` (bareback), `+2` on `stay_in_saddle` if `mountSaddleKind === 'military'`, and `-5` if mount is tagged `mount:ill_suited` (or unsuitable biped/aquatic/wrong size).
  - `executeRideMountTask(state, riderId, mountId, taskId)`:
    - Evaluates all 12 SRD Ride tasks:
      - `control_mount_in_battle` (DC 20; auto-succeeds for `combat_riding` / `war_trained` mounts; tries `unconscious_control` DC 50 free action first if requested).
      - `fight_with_warhorse` (DC 10 free action on `combat_riding` / `war_trained` mounts).
      - `spur_mount` (DC 15 move action: increases mount speed by `+10 ft` for 1 round and deals `2^(consecutiveSpurRounds - 1)` damage: `1, 2, 4, 8...` HP to the mount!).
      - `cover` (DC 15: sets `activeMountCoverMode: 'cover'`, granting `+4` cover AC while preventing rider attacks/spells) and `attack_from_cover` (DC 60: sets `activeMountCoverMode: 'attack_from_cover'`, granting cover AC *without* blocking attacks/spells).
      - `fast_mount_dismount` (DC 20: checks mount size <= rider size + 1; free action on success, move action on failure), `guide_with_knees` (DC 5), `stay_in_saddle` (DC 5), `soft_fall` (DC 15; deals `1d6` falling damage to rider on failure), `leap` (DC 15 using `min(rideMod, mountJumpMod)`), and `stand_on_mount` (DC 40).

### Step 4: Homestead Resident & Bed Management SPOCs + Homestead Modal UI (`src/systems/labor/settlement.system.ts`, `src/rendering/ui/modals/HomesteadModal.tsx`, `src/rendering/ui/cartridges/dnd35e/DnD35eSheetCompanionsTab.tsx`)
- Build the 4-tab `HomesteadModal.tsx` (`UIMode.Homestead`, `IntentType.ToggleHomestead`, hotkeys `O` & `P`, HUD Dock button, and `__hearthstone__` bridge option) featuring:
  1. **Residents, Companions & Tamed Beasts:** Per-domain authority badges (`Battle`, `Work`, `Schedule`, `Mount`), Occupation/Hobby/Bed selectors, Shopkeeper/Innkeeper toggles, **Handle Animal General Purpose & Trick Trainer + Push Animal**, **Ride Mount Maneuvers**, and **5-Slot Custom-GX Gambit Builder**.
  2. **Policies & Treasury:** Settlement Rank, Fertility, Treasury claim, Taxes, and Policy toggles.
  3. **Crops & Pastures:** Crop plots & Pasture livestock overview.
  4. **Leadership & Authority Matrix:** D&D 3.5e Leadership Score breakdown, Cohort ECL cap, Level 1–6 Follower table, and declarative Command Authority Matrix display.
