import { describe, expect, test } from 'bun:test';
import { renderToString } from 'preact-render-to-string';
import { dispatchAction } from '../../src/actions/action.registry.ts';
import { createToggleHomesteadAction } from '../../src/actions/core.actions.ts';
import { processSelectDialogueOptionIntent } from '../../src/actions/dialogue.actions.ts';
import { RelationshipAxisKey } from '../../src/constants/personality.constants.ts';
import { HEARTHSTONE_HUB_DIALOGUE_ID } from '../../src/constants/settlement.constants.ts';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { collectOwnedEntityIds } from '../../src/core/ecs/ecs_ownership.ts';
import { PresentationDomain } from '../../src/core/presentation_queue.ts';
import { initRNG } from '../../src/core/rng.ts';
import { DnD35eSheetCompanionsTab } from '../../src/rendering/ui/cartridges/dnd35e/DnD35eSheetCompanionsTab.tsx';
import { uiStore } from '../../src/rendering/ui/core/ui_store.ts';
import { HomesteadModal } from '../../src/rendering/ui/modals/HomesteadModal.tsx';
import { applyCharacterCreationToPlayer } from '../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { applyLevelUpToActor } from '../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import { resolveDnD35eMeleeAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import {
  clearActorMountedCover,
  computeHandleAnimalCheckContext,
  computeLeadershipScoreBreakdown,
  computeRideCheckModifier,
  executeRideMountTask,
  handleAnimalKnownTrickCheck,
  pushAnimalCompanionOrder,
  rearWildCreatureCheck,
  resolveDnD35eCommandAuthority,
  resolveDnD35eCommandAuthorityProfile,
  resolveLeadershipCohortAndFollowers,
  trainAnimalCompanionTrick,
  trainAnimalGeneralPurpose
} from '../../src/rulesets/dnd35e/command_authority.ts';
import {
  bindCohortEntityToMaster,
  bindFollowerEntityToMaster,
  bindTamedOrPurchasedBeastToMaster
} from '../../src/rulesets/dnd35e/companions.ts';
import { executeDnD35eSpellCast } from '../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { prepareSpellIntoSlot } from '../../src/rulesets/dnd35e/magic/spellbook_actions.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { processAITurn } from '../../src/systems/ai.system.ts';
import {
  assignCompanionCommandTarget,
  setCompanionGambits,
  setCompanionStance,
  updateControllerLink
} from '../../src/systems/companion_commands.system.ts';
import { grantAndEquipItemToActor } from '../../src/systems/inventory.system.ts';
import { assignLivestockToPasture, createPastureZone } from '../../src/systems/labor/pasture.system.ts';
import {
  assignResidentHobby,
  assignResidentOccupation,
  assignSettlementRole,
  bindResidentHomeBed,
  foundOrBindAreaSettlement,
  resolveActorBedQualityMultiplier,
  resolveAreaSettlement,
  updateResidentJobPriority
} from '../../src/systems/labor/settlement.system.ts';
import { buildHearthstoneHubDialogueTree } from '../../src/systems/labor/settlement_hubs.ts';
import { buildDialogueContextFactBag } from '../../src/systems/social/procedural_dialogue.ts';
import { adjustDirectedSocialAxis } from '../../src/systems/social/social_graph.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type PositionComponent,
  type ScheduleComponent
} from '../../src/types/components.types.ts';
import { type EntityId, type GameState, UIMode } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import type { MeleeAttackIntent } from '../../src/types/intents/intent.union.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function spawnTestActor(
  state: GameState,
  name: string,
  x: number,
  y: number,
  tags: ReadonlyArray<string> = [],
  factionId = 'player'
): { state: GameState; entityId: EntityId } {
  let nextState: GameState;
  let entityId: EntityId;
  [nextState, entityId] = createEntity(state);
  nextState = addComponent(nextState, entityId, { type: ComponentType.Actor, speed: 100 });
  nextState = addComponent(nextState, entityId, { type: ComponentType.Position, x, y });
  nextState = addComponent(nextState, entityId, {
    type: ComponentType.Identity,
    name,
    mannerisms: ['steady']
  });
  nextState = addComponent(nextState, entityId, {
    type: ComponentType.Fighter,
    hp: 20,
    maxHp: 20,
    attack: 4,
    defense: 14,
    level: 2,
    xp: 0,
    xpGiven: 25
  });
  nextState = addComponent(nextState, entityId, { type: ComponentType.Faction, factionId });
  nextState = addComponent(nextState, entityId, {
    type: ComponentType.Attitude,
    attitude: factionId === 'player' ? 'helpful' : 'hostile'
  });
  nextState = addComponent(nextState, entityId, { type: ComponentType.AI, profileId: 'companion_default' });
  if (tags.length > 0) {
    nextState = addComponent(nextState, entityId, { type: ComponentType.Tags, tags });
  }
  return { state: nextState, entityId };
}

describe('Milestone 211: Command Authority Matrix, D&D 3.5e Leadership / Handle Animal / Ride, Gambits & Homestead UI', () => {
  loadCampaignFromDisk('dnd35e-crypt');

  test('1. Multi-Domain 5-Tier Command Authority Matrix resolves battle, work, schedule, and mount granularity', () => {
    const { state: baseState, playerId } = buildOpenArenaState('dnd35e-crypt');
    let state = applyCharacterCreationToPlayer(baseState, playerId, {
      raceId: 'human',
      classId: 'druid',
      alignment: 'neutral_good',
      abilityMethod: 'point_buy',
      pointBuyBudget: 25,
      baseAbilityScores: { str: 10, dex: 14, con: 12, int: 10, wis: 16, cha: 14 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { handle_animal: 4, ride: 4 },
      selectedFeats: ['spell_focus_conjuration'],
      knownSpells: [],
      equipmentPackageId: 'skirmisher_scout',
      animalCompanionId: 'wolf'
    });

    // 1. Disloyal / low-loyalty resident (Loyalty -45 <= BROKEN_LOYALTY_THRESHOLD -40) -> 'none'
    const resA = spawnTestActor(state, 'Unruly Settler', 6, 5, ['role:resident']);
    state = resA.state;
    state = adjustDirectedSocialAxis(state, resA.entityId, playerId, RelationshipAxisKey.Loyalty, -45);
    expect(resolveDnD35eCommandAuthority(state, playerId, resA.entityId)).toBe('none');

    // 2. Strained loyalty resident (Loyalty -15 <= STRAINED_LOYALTY_THRESHOLD -10) -> 'broad_delegation'
    const resB = spawnTestActor(state, 'Village Merchant', 7, 5, ['role:resident']);
    state = resB.state;
    state = adjustDirectedSocialAxis(state, resB.entityId, playerId, RelationshipAxisKey.Loyalty, -15);
    const profB = resolveDnD35eCommandAuthorityProfile(state, playerId, resB.entityId);
    expect(profB.domains.work).toBe('broad_delegation');
    expect(profB.canAssignBroadWorkRole).toBe(true);
    expect(profB.canAssignOccupationAndPriorities).toBe(false);

    // 3. Loyal resident (Loyalty 50) -> 'schedule_and_policy' for work & schedule
    const resC = spawnTestActor(state, 'Loyal Farmer', 8, 5, ['role:resident']);
    state = resC.state;
    state = adjustDirectedSocialAxis(state, resC.entityId, playerId, RelationshipAxisKey.Loyalty, 50);
    const profC = resolveDnD35eCommandAuthorityProfile(state, playerId, resC.entityId);
    expect(profC.domains.work).toBe('schedule_and_policy');
    expect(profC.domains.schedule).toBe('schedule_and_policy');
    expect(profC.canAssignOccupationAndPriorities).toBe(true);
    expect(profC.canAssignHobbyAndBed).toBe(true);

    // 4. Sapient Cohort (Loyalty 60) -> 'tactical_directive' across battle
    const resCohort = spawnTestActor(state, 'Elven Ranger Cohort', 6, 6, []);
    state = resCohort.state;
    state = updateControllerLink(state, resCohort.entityId, {
      controllerEntityId: playerId,
      tags: ['cohort']
    });
    state = adjustDirectedSocialAxis(state, resCohort.entityId, playerId, RelationshipAxisKey.Loyalty, 60);
    const profCohort = resolveDnD35eCommandAuthorityProfile(state, playerId, resCohort.entityId);
    expect(profCohort.domains.battle).toBe('tactical_directive');
    expect(profCohort.canEditGambits).toBe(true);
    expect(profCohort.canFocusTarget).toBe(true);

    // 5. Dominated / Mindless Undead Thrall -> 'direct_control' across all domains regardless of loyalty
    const resThrall = spawnTestActor(state, 'Rebuked Skeleton', 7, 6, ['type:undead']);
    state = resThrall.state;
    state = updateControllerLink(state, resThrall.entityId, {
      controllerEntityId: playerId,
      tags: ['rebuked_undead']
    });
    state = adjustDirectedSocialAxis(state, resThrall.entityId, playerId, RelationshipAxisKey.Loyalty, -50);
    const profThrall = resolveDnD35eCommandAuthorityProfile(state, playerId, resThrall.entityId);
    expect(profThrall.overallTier).toBe('direct_control');
    expect(profThrall.domains.battle).toBe('direct_control');
    expect(profThrall.domains.work).toBe('direct_control');
    expect(profThrall.unconditionalCompliance).toBe(true);

    // Procedural dialogue fact bag exposes rel.commandAuthority & domain facts (speaker = NPC, listener = player)
    const facts = buildDialogueContextFactBag(state, resThrall.entityId, playerId);
    expect(facts['rel.commandAuthority']).toBe('direct_control');
    expect(facts['rel.commandAuthority.battle']).toBe('direct_control');
  });

  test('2. D&D 3.5e DMG p. 106 Leadership Score, Cohort ECL Cap, and Follower Tiers 1–6', () => {
    const { state: baseState, playerId } = buildOpenArenaState('dnd35e-crypt');
    let state = applyCharacterCreationToPlayer(baseState, playerId, {
      raceId: 'human',
      classId: 'fighter',
      alignment: 'lawful_good',
      abilityMethod: 'point_buy',
      pointBuyBudget: 25,
      baseAbilityScores: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 16 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { handle_animal: 4, ride: 4 },
      selectedFeats: ['power_attack', 'cleave', 'weapon_focus_longsword'],
      knownSpells: [],
      equipmentPackageId: 'heavy_vanguard'
    });

    // Level up chronologically from Level 1 to Level 6 and select 'leadership' feat at Level 6
    for (let lvl = 2; lvl <= 6; lvl++) {
      const lvlRes = applyLevelUpToActor(state, playerId, {
        classId: 'fighter',
        hpGained: 8,
        addedSkillRanks: { handle_animal: 1, ride: 1 },
        selectedFeats: lvl === 6 ? ['leadership'] : lvl % 2 === 0 ? ['mounted_combat'] : []
      });
      expect(lvlRes.success).toBe(true);
      state = lvlRes.state;
    }

    // Bind a stronghold to trigger +2 Base of Operations bonus on Followers, and set Fame = 80 (+2 Great Renown)
    state = foundOrBindAreaSettlement(state, { name: 'Oakhaven Keep' }).state;
    state = addComponent(state, playerId, {
      type: ComponentType.Memory,
      knowledge: {},
      rumorPool: [],
      factionStandings: {},
      fame: 80,
      infamy: 55 // Cruelty penalty (-2 Cohort, -1 Followers)
    });

    const breakdown = computeLeadershipScoreBreakdown(state, playerId);
    expect(breakdown.hasLeadershipFeat).toBe(true);
    // Base Level 6 + CHA (+3) + Fame (+2) = 11
    expect(breakdown.characterLevel).toBe(6);
    expect(breakdown.chaModifier).toBe(3);
    // Cohort score: 11 - 2 (cruelty) = 9
    expect(breakdown.effectiveCohortScore).toBe(9);
    // Follower score: 11 + 2 (stronghold) - 1 (cruelty) = 12
    expect(breakdown.effectiveFollowerScore).toBe(12);

    const table = resolveLeadershipCohortAndFollowers(state, playerId);
    // Master is Level 6 -> Cohort max ECL capped at masterLevel - 2 = 4 (even though score 9 allows 6)
    expect(table.cohortMaxEcl).toBe(4);
    // Follower score 12 -> 8 L1 followers, 0 L2 followers (DMG p. 106 row 12: [8, 0, 0, 0, 0, 0])
    expect(table.followerCapsByLevel.find((t) => t.level === 1)?.maxCount).toBe(8);
    expect(table.followerCapsByLevel.find((t) => t.level === 2)?.maxCount).toBe(0);

    // Binding a Level 5 Cohort fails because maxAllowedCohortEcl is 4
    const highCohort = spawnTestActor(state, 'Over-Level Paladin', 6, 5);
    state = highCohort.state;
    state = setDnD35EntityData(state, highCohort.entityId, {
      ...getDnD35EntityData(state, highCohort.entityId),
      tracks: [{ trackId: 'fighter', kind: 'class', levels: 5, hitDie: 10, babProgression: 'full', goodSaves: ['fort'] }]
    });
    const rejectedCohort = bindCohortEntityToMaster(state, playerId, highCohort.entityId);
    expect(rejectedCohort.eligible).toBe(false);

    // Binding a Level 1 Follower succeeds and increments activeCount
    const follower1 = spawnTestActor(state, 'Militia Guard', 7, 5);
    state = follower1.state;
    state = setDnD35EntityData(state, follower1.entityId, {
      ...getDnD35EntityData(state, follower1.entityId),
      tracks: [{ trackId: 'fighter', kind: 'class', levels: 1, hitDie: 10, babProgression: 'full', goodSaves: ['fort'] }]
    });
    const boundFollower = bindFollowerEntityToMaster(state, playerId, follower1.entityId);
    expect(boundFollower.eligible).toBe(true);
    state = boundFollower.state;

    // Binding a Level 3 Follower fails because score 12 has 0 L3 follower slots
    const follower3 = spawnTestActor(state, 'Veteran Sergeant', 8, 5);
    state = follower3.state;
    state = setDnD35EntityData(state, follower3.entityId, {
      ...getDnD35EntityData(state, follower3.entityId),
      tracks: [{ trackId: 'fighter', kind: 'class', levels: 3, hitDie: 10, babProgression: 'full', goodSaves: ['fort'] }]
    });
    const rejectedFollower = bindFollowerEntityToMaster(state, playerId, follower3.entityId);
    expect(rejectedFollower.eligible).toBe(false);
  });

  test('3. D&D 3.5e PHB p. 74–75 Handle Animal: Class Companions vs. Tamed Beasts, 12 Tricks, 7 General Purposes & Push/Down/Unnatural Gates', () => {
    const { state: baseState, playerId } = buildOpenArenaState('dnd35e-crypt');
    let state = applyCharacterCreationToPlayer(baseState, playerId, {
      raceId: 'human',
      classId: 'druid',
      alignment: 'neutral_good',
      abilityMethod: 'point_buy',
      pointBuyBudget: 25,
      baseAbilityScores: { str: 10, dex: 12, con: 12, int: 10, wis: 16, cha: 16 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { handle_animal: 4, ride: 4 },
      selectedFeats: ['spell_focus_conjuration', 'animal_affinity'],
      knownSpells: [],
      equipmentPackageId: 'skirmisher_scout',
      animalCompanionId: 'wolf'
    });

    // Give Druid +25 Handle Animal ranks so all skill checks succeed deterministically
    const druidDnd = getDnD35EntityData(state, playerId);
    state = setDnD35EntityData(state, playerId, {
      ...druidDnd,
      skillRanks: { ...druidDnd.skillRanks, handle_animal: 25, ride: 25 }
    });

    const druidWolfId = state.entities.find(
      (id) => getComponent(state, id, ComponentType.ControllerLink)?.controllerEntityId === playerId
    )!;
    expect(druidWolfId).toBeDefined();

    // Class-feature animal companion gets +4 Link bonus, 1 bonus trick at Druid 1, and Free/Move action handling
    const wolfCtx = computeHandleAnimalCheckContext(state, playerId, druidWolfId);
    expect(wolfCtx.isClassAnimalCompanion).toBe(true);
    expect(wolfCtx.linkCircumstanceBonus).toBe(4);
    expect(wolfCtx.bonusTricks).toBe(1);
    expect(wolfCtx.maxTrickSlots).toBe(7); // INT 2 * 3 + 1 bonus trick = 7
    expect(wolfCtx.handleActionCost).toBe('free');
    expect(wolfCtx.pushActionCost).toBe('move');

    // Spawn a tamed/purchased beast (INT 2, NOT a class companion, starts with only 'attack' and 'heel')
    const tamedSpawn = spawnTestActor(state, 'Purchased Mastiff', 6, 6, ['type:animal', 'trait:scent']);
    state = tamedSpawn.state;
    const baseMastiffDnd = getDnD35EntityData(state, tamedSpawn.entityId);
    state = setDnD35EntityData(state, tamedSpawn.entityId, {
      ...baseMastiffDnd,
      abilityScores: {
        ...baseMastiffDnd.abilityScores,
        int: { ...baseMastiffDnd.abilityScores.int, base: 2 }
      }
    });
    state = bindTamedOrPurchasedBeastToMaster(state, playerId, tamedSpawn.entityId, {
      isPurchasedDomestic: true,
      initialTricks: ['attack', 'heel']
    });

    const tamedCtx = computeHandleAnimalCheckContext(state, playerId, tamedSpawn.entityId);
    expect(tamedCtx.isClassAnimalCompanion).toBe(false);
    expect(tamedCtx.linkCircumstanceBonus).toBe(0);
    expect(tamedCtx.bonusTricks).toBe(0);
    expect(tamedCtx.maxTrickSlots).toBe(6); // INT 2 * 3 = 6
    expect(tamedCtx.handleActionCost).toBe('move');
    expect(tamedCtx.pushActionCost).toBe('full_round');

    // Wounding the tamed mastiff increases Handle Animal DCs by +2
    const mastiffFighter = getComponent(state, tamedSpawn.entityId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, tamedSpawn.entityId, { ...mastiffFighter, hp: 10 });
    initRNG(42);
    const woundedCheck = handleAnimalKnownTrickCheck(state, playerId, tamedSpawn.entityId, 'attack');
    expect(woundedCheck.dc).toBe(12); // Base DC 10 + 2 wounded = 12
    expect(woundedCheck.success).toBe(true);

    // Without 'down' trick, mastiff in combat cannot be ordered to 'passive'
    const undeadEnemy = spawnTestActor(state, 'Crypt Zombie', 7, 6, ['type:undead'], 'monster');
    state = undeadEnemy.state;
    const blockedPassive = setCompanionStance(state, tamedSpawn.entityId, 'passive');
    expect(getComponent(blockedPassive, tamedSpawn.entityId, ComponentType.ControllerLink)?.stance).toBe('defensive');

    // Without 'attack_unnatural' (2-slot trick) or Push Animal, mastiff refuses to target undead
    const blockedUndeadTarget = assignCompanionCommandTarget(
      state,
      playerId,
      undeadEnemy.entityId,
      tamedSpawn.entityId
    ).state;
    expect(
      getComponent(blockedUndeadTarget, tamedSpawn.entityId, ComponentType.ControllerLink)?.commandTargetId
    ).toBeUndefined();

    // Pushing the mastiff (DC 25 + 2 wounded = 27) unlocks untrained & unnatural-target commands for 10 turns
    const pushed = pushAnimalCompanionOrder(state, playerId, tamedSpawn.entityId);
    expect(pushed.dc).toBe(27);
    expect(pushed.success).toBe(true);
    state = pushed.state;
    const allowedAfterPush = assignCompanionCommandTarget(
      state,
      playerId,
      undeadEnemy.entityId,
      tamedSpawn.entityId
    ).state;
    expect(getComponent(allowedAfterPush, tamedSpawn.entityId, ComponentType.ControllerLink)?.commandTargetId).toBe(
      undeadEnemy.entityId
    );

    // Clear push window, then train 'down' trick and 'combat_riding' general purpose
    state = updateControllerLink(state, tamedSpawn.entityId, { pushedUntilTurn: null });
    const trainedDown = trainAnimalCompanionTrick(state, playerId, tamedSpawn.entityId, 'down');
    expect(trainedDown.success).toBe(true);
    state = trainedDown.state;
    const allowedPassive = setCompanionStance(state, tamedSpawn.entityId, 'passive');
    expect(getComponent(allowedPassive, tamedSpawn.entityId, ComponentType.ControllerLink)?.stance).toBe('passive');

    const trainedPurpose = trainAnimalGeneralPurpose(state, playerId, tamedSpawn.entityId, 'combat_riding');
    expect(trainedPurpose.success).toBe(true);
    state = trainedPurpose.state;
    const linkAfterPurpose = getComponent(state, tamedSpawn.entityId, ComponentType.ControllerLink)!;
    expect(linkAfterPurpose.generalPurpose).toBe('combat_riding');
    expect(resolveDnD35eCommandAuthorityProfile(state, playerId, tamedSpawn.entityId).isWarTrainedMount).toBe(true);

    // Rear wild animal check (DC 15 + HD)
    const rearNormal = rearWildCreatureCheck(state, playerId, tamedSpawn.entityId, 'animal');
    expect(rearNormal.success).toBe(true);
  });

  test('4. D&D 3.5e PHB p. 80 Ride Skill: 12 Ride Tasks, Warhorse vs. Non-War Mount, Handle Animal Synergy & Spur Mount', () => {
    const { state: baseState, playerId } = buildOpenArenaState('dnd35e-crypt');
    let state = applyCharacterCreationToPlayer(baseState, playerId, {
      raceId: 'human',
      classId: 'fighter',
      alignment: 'lawful_good',
      abilityMethod: 'point_buy',
      pointBuyBudget: 25,
      baseAbilityScores: { str: 14, dex: 16, con: 14, int: 10, wis: 10, cha: 12 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { handle_animal: 4, ride: 4 },
      selectedFeats: ['mounted_combat', 'animal_affinity'],
      knownSpells: [],
      equipmentPackageId: 'skirmisher_scout'
    });
    // Level up to Level 2 to reach 5 ranks in Handle Animal (+2 Ride synergy!)
    const lvl2Res = applyLevelUpToActor(state, playerId, {
      classId: 'fighter',
      hpGained: 8,
      addedSkillRanks: { handle_animal: 1, ride: 1 },
      selectedFeats: ['ride_by_attack']
    });
    expect(lvl2Res.success).toBe(true);
    state = lvl2Res.state;

    const mountSpawn = spawnTestActor(state, 'Light Horse', 6, 5, ['type:animal']);
    state = mountSpawn.state;
    const baseMountDnd = getDnD35EntityData(state, mountSpawn.entityId);
    state = setDnD35EntityData(state, mountSpawn.entityId, {
      ...baseMountDnd,
      sizeCategory: 'large',
      abilityScores: {
        ...baseMountDnd.abilityScores,
        int: { ...baseMountDnd.abilityScores.int, base: 2 }
      }
    });
    state = bindTamedOrPurchasedBeastToMaster(state, playerId, mountSpawn.entityId, {
      isPurchasedDomestic: true,
      generalPurpose: 'riding',
      saddleKind: 'military'
    });

    // Verify 5+ ranks Handle Animal grants +2 synergy, and Military Saddle grants +2 on stay_in_saddle
    const rideModStay = computeRideCheckModifier(state, playerId, mountSpawn.entityId, 'stay_in_saddle');
    expect(rideModStay.breakdown).toContain('Military Saddle +2');
    expect(rideModStay.modifier).toBeGreaterThanOrEqual(12);

    // Non-war mount requires DC 20 control_mount_in_battle check (does NOT bypass automatically)
    const nonWarControl = executeRideMountTask(state, playerId, mountSpawn.entityId, 'control_mount_in_battle');
    expect(nonWarControl.bypassedBecauseWarTrained).toBe(false);

    // Upgrade mount to war-trained ('combat_riding') -> control_mount_in_battle bypasses check and auto-succeeds!
    state = updateControllerLink(state, mountSpawn.entityId, {
      generalPurpose: 'combat_riding',
      tags: ['purchased_beast', 'mount', 'war_trained']
    });
    const warControl = executeRideMountTask(state, playerId, mountSpawn.entityId, 'control_mount_in_battle');
    expect(warControl.bypassedBecauseWarTrained).toBe(true);
    expect(warControl.success).toBe(true);

    // Give rider +25 Ride skill so Spur Mount (DC 15) and Fast Mount (DC 20) succeed deterministically
    const riderDnd = getDnD35EntityData(state, playerId);
    state = setDnD35EntityData(state, playerId, {
      ...riderDnd,
      skillRanks: { ...riderDnd.skillRanks, ride: 25 }
    });

    // Spur Mount (DC 15): consecutive rounds deal 1, then 2 damage and add +10 ft land speed modifier
    const spur1 = executeRideMountTask(state, playerId, mountSpawn.entityId, 'spur_mount');
    expect(spur1.success).toBe(true);
    expect(spur1.spurDamageDealt).toBe(1);
    state = spur1.state;
    const spur2 = executeRideMountTask(state, playerId, mountSpawn.entityId, 'spur_mount');
    expect(spur2.success).toBe(true);
    expect(spur2.spurDamageDealt).toBe(2);

    // Fast mount/dismount (DC 20) succeeds on Large mount for Medium rider (+1 size difference)
    const fastMount = executeRideMountTask(spur2.state, playerId, mountSpawn.entityId, 'fast_mount_dismount');
    expect(fastMount.success).toBe(true);
    expect(fastMount.actionCost).toBe('free');
  });

  test('5. Custom-GX 5-Slot Companion Gambit System executes ordered IF/THEN rules in live AI turns', () => {
    const { state: baseState, playerId } = buildOpenArenaState('dnd35e-crypt', {
      tileId: 'stone_floor',
      playerX: 5,
      playerY: 5
    });
    const cohortSpawn = spawnTestActor(baseState, 'Loyal Cohort', 6, 5);
    let state = cohortSpawn.state;
    const cohortId = cohortSpawn.entityId;
    state = updateControllerLink(state, cohortId, {
      controllerEntityId: playerId,
      tags: ['cohort'],
      stance: 'defensive'
    });
    state = adjustDirectedSocialAxis(state, cohortId, playerId, RelationshipAxisKey.Loyalty, 60);

    const nearGoblin = spawnTestActor(state, 'Near Goblin', 6, 6, [], 'monster');
    state = nearGoblin.state;
    const woundedOrc = spawnTestActor(state, 'Wounded Orc', 6, 4, [], 'monster');
    state = woundedOrc.state;
    const orcFighter = getComponent(state, woundedOrc.entityId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, woundedOrc.entityId, { ...orcFighter, hp: 5, maxHp: 20 });

    // Program Gambit Rule #1: IF enemy_hp_below -> THEN focus_weakest_enemy
    const gambitRes1 = setCompanionGambits(state, playerId, cohortId, [
      {
        id: 'g1',
        enabled: true,
        when: 'enemy_hp_below',
        then: 'focus_weakest_enemy'
      }
    ]);
    expect(gambitRes1.success).toBe(true);
    state = gambitRes1.state;

    const turn1 = processAITurn(state, cohortId);
    expect(turn1.intent?.type).toBe(IntentType.MeleeAttack);
    expect((turn1.intent as MeleeAttackIntent).defenderId).toBe(woundedOrc.entityId);

    // Program Gambit Rule #1: IF self_hp_below -> THEN retreat_to_leader (adjacent to leader -> waits/holds)
    const cohortFighter = getComponent(state, cohortId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, cohortId, { ...cohortFighter, hp: 4, maxHp: 20 });
    const gambitRes2 = setCompanionGambits(state, playerId, cohortId, [
      {
        id: 'g_retreat',
        enabled: true,
        when: 'self_hp_below',
        then: 'retreat_to_leader'
      }
    ]);
    expect(gambitRes2.success).toBe(true);
    state = gambitRes2.state;

    const turn2 = processAITurn(state, cohortId);
    expect(turn2.intent?.type).toBe(IntentType.Wait);
  });

  test('6. Homestead Resident & Policy Board Modal, Hearthstone Dialogue Option, and Exclusive Bed Claiming', () => {
    const { state: baseState, playerId } = buildOpenArenaState('dnd35e-crypt');
    let state = applyCharacterCreationToPlayer(baseState, playerId, {
      raceId: 'human',
      classId: 'druid',
      alignment: 'neutral_good',
      abilityMethod: 'point_buy',
      pointBuyBudget: 25,
      baseAbilityScores: { str: 10, dex: 12, con: 14, int: 10, wis: 16, cha: 14 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { handle_animal: 4, survival: 4 },
      selectedFeats: ['spell_focus_conjuration'],
      knownSpells: [],
      equipmentPackageId: 'skirmisher_scout',
      animalCompanionId: 'wolf'
    });

    state = foundOrBindAreaSettlement(state, { name: 'Greenhollow Homestead' }).state;

    // Spawn a loyal settler and a royal bed furniture entity
    const settlerSpawn = spawnTestActor(state, 'Martha the Settler', 7, 5, ['role:resident']);
    state = settlerSpawn.state;
    const settlerId = settlerSpawn.entityId;
    state = adjustDirectedSocialAxis(state, settlerId, playerId, RelationshipAxisKey.Loyalty, 75);

    let bedId: EntityId;
    [state, bedId] = createEntity(state);
    state = addComponent(state, bedId, { type: ComponentType.Position, x: 8, y: 5 });
    state = addComponent(state, bedId, {
      type: ComponentType.Identity,
      name: 'Royal Canopy Bed',
      mannerisms: []
    });
    state = addComponent(state, bedId, {
      type: ComponentType.Tags,
      tags: ['furniture:bed', 'furniture:quality_1.5']
    });

    // Authority-gated occupation, hobby, priority, and exclusive bed assignment
    const occRes = assignResidentOccupation(state, playerId, settlerId, 'farmer');
    expect(occRes.success).toBe(true);
    state = occRes.state;

    const hobRes = assignResidentHobby(state, playerId, settlerId, 'stargazing');
    expect(hobRes.success).toBe(true);
    state = hobRes.state;

    const prioRes = updateResidentJobPriority(state, playerId, settlerId, 'farming', 5);
    expect(prioRes.success).toBe(true);
    state = prioRes.state;

    const bedRes = bindResidentHomeBed(state, playerId, settlerId, bedId);
    expect(bedRes.success).toBe(true);
    state = bedRes.state;
    expect(
      (getComponent(state, settlerId, ComponentType.Schedule) as ScheduleComponent | undefined)?.boundPlaces[
        'place:home'
      ]?.entityId
    ).toBe(bedId);
    expect(resolveActorBedQualityMultiplier(state, settlerId)).toBeGreaterThan(1.0);

    // Hearthstone hub dialogue includes hearthstone_open_homestead_board -> transitions to UIMode.Homestead
    const hearthTree = buildHearthstoneHubDialogueTree(state, settlerId);
    expect(
      hearthTree.nodes['hearthstone_root']?.options.some((o) => o.id === 'hearthstone_open_homestead_board')
    ).toBe(true);
    const dialogueOpened: GameState = {
      ...state,
      uiMode: UIMode.Dialogue,
      activeDialogue: {
        treeId: HEARTHSTONE_HUB_DIALOGUE_ID,
        currentNodeId: 'hearthstone_root',
        npcEntityId: settlerId
      }
    };
    const afterSelect = processSelectDialogueOptionIntent(dialogueOpened, {
      type: IntentType.SelectDialogueOption,
      entityId: playerId,
      optionId: 'hearthstone_open_homestead_board',
      isImmediate: true
    }).state;
    expect(afterSelect.uiMode).toBe(UIMode.Homestead);

    // ToggleHomestead action toggles UIMode.Homestead closed and open
    const closed = dispatchAction(afterSelect, createToggleHomesteadAction(playerId)).state;
    expect(closed.uiMode).toBe(UIMode.Game);
    const reopened = dispatchAction(closed, createToggleHomesteadAction(playerId)).state;
    expect(reopened.uiMode).toBe(UIMode.Homestead);

    // Render <HomesteadModal /> and <DnD35eSheetCompanionsTab /> via Preact SSR
    uiStore.syncFromPresenter(reopened, false, new Set([PresentationDomain.Modals, PresentationDomain.HUD]));
    const modalHtml = renderToString(<HomesteadModal />);
    expect(modalHtml).toContain('Greenhollow Homestead');
    expect(modalHtml).toContain('Martha the Settler');
    expect(modalHtml).toContain('Schedule &amp; Policy');

    const sheetHtml = renderToString(<DnD35eSheetCompanionsTab state={reopened} playerId={playerId} />);
    expect(sheetHtml).toContain('Leadership &amp; Command Authority');
  });

  test('7. Audit Regressions: followsAcrossAreas Policy, Mounted Cover + Blocking, Ride ACP, Role Guard & Interactive UI', () => {
    const { state: baseState, playerId } = buildOpenArenaState('dnd35e-crypt');
    let state = applyCharacterCreationToPlayer(baseState, playerId, {
      raceId: 'human',
      classId: 'druid',
      alignment: 'NG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 25,
      baseAbilityScores: { str: 14, dex: 14, con: 12, int: 10, wis: 16, cha: 14 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { handle_animal: 4, ride: 4 },
      selectedFeats: ['spell_focus_conjuration', 'mounted_combat'],
      knownSpells: ['cure_light_wounds'],
      equipmentPackageId: 'skirmisher_scout',
      animalCompanionId: 'wolf'
    });

    // Audit #1: Declarative followsAcrossAreas / followsControllerAcrossAreas area-transition policy
    const wolfId = state.entities.find(
      (id) => getComponent(state, id, ComponentType.ControllerLink)?.controllerEntityId === playerId
    )!;
    expect(collectOwnedEntityIds(state, playerId)).toContain(wolfId);

    const heldWolfState = setCompanionStance(state, wolfId, 'hold');
    expect(collectOwnedEntityIds(heldWolfState, playerId)).not.toContain(wolfId);

    // Livestock assigned to a pasture gets followsAcrossAreas: false -> stays anchored in pasture
    const cowSpawn = spawnTestActor(state, 'Pasture Cow', 4, 4, ['type:animal']);
    state = cowSpawn.state;
    state = createPastureZone(state, {
      id: 'north_pasture',
      name: 'North Pasture',
      cells: [
        { x: 4, y: 4, z: 0 },
        { x: 5, y: 4, z: 0 }
      ]
    });
    const pastureRes = assignLivestockToPasture(state, cowSpawn.entityId, playerId, 'north_pasture');
    expect(pastureRes.assigned).toBe(true);
    state = pastureRes.state;
    expect(getComponent(state, cowSpawn.entityId, ComponentType.ControllerLink)?.followsAcrossAreas).toBe(false);
    expect(collectOwnedEntityIds(state, playerId)).not.toContain(cowSpawn.entityId);

    // AI profile from default/ai.json with followsControllerAcrossAreas: false (colony_laborer) does NOT migrate with leader
    const defaultAi = loadCampaignFromDisk('default').ai;
    expect(defaultAi['colony_laborer']?.followsControllerAcrossAreas).toBe(false);
    expect(defaultAi['town_resident_utility']?.followsControllerAcrossAreas).toBe(false);
    state = {
      ...state,
      campaign: {
        ...state.campaign,
        ai: {
          ...(state.campaign.ai ?? {}),
          colony_laborer: defaultAi['colony_laborer']!,
          town_resident_utility: defaultAi['town_resident_utility']!
        }
      }
    };
    const laborerSpawn = spawnTestActor(state, 'Town Laborer', 6, 4, ['role:resident']);
    state = laborerSpawn.state;
    state = addComponent(state, laborerSpawn.entityId, {
      type: ComponentType.AI,
      profileId: 'colony_laborer'
    });
    state = updateControllerLink(state, laborerSpawn.entityId, {
      controllerEntityId: playerId,
      role: 'resident'
    });
    expect(collectOwnedEntityIds(state, playerId)).not.toContain(laborerSpawn.entityId);

    // AI profile whose 'follow' behavior entry explicitly sets followsAcrossAreas: false does NOT migrate
    state = {
      ...state,
      campaign: {
        ...state.campaign,
        ai: {
          ...(state.campaign.ai ?? {}),
          local_escort_test: {
            id: 'local_escort_test',
            name: 'Local Escort',
            behaviors: [{ behaviorId: 'follow', priority: 10, followsAcrossAreas: false }]
          }
        }
      }
    };
    const localFollowSpawn = spawnTestActor(state, 'Local Escort', 7, 4, ['role:resident']);
    state = localFollowSpawn.state;
    state = addComponent(state, localFollowSpawn.entityId, {
      type: ComponentType.AI,
      profileId: 'local_escort_test'
    });
    state = updateControllerLink(state, localFollowSpawn.entityId, {
      controllerEntityId: playerId,
      role: 'cohort'
    });
    expect(collectOwnedEntityIds(state, playerId)).not.toContain(localFollowSpawn.entityId);

    // Audit #3: Ride Armor Check Penalty applies ONLY to fast_mount_dismount (SRD Ride footnote 1)
    const equipHide = grantAndEquipItemToActor(state, playerId, 'hide_armor');
    expect(equipHide.equipped).toBe(true);
    state = equipHide.state;

    const mountSpawn = spawnTestActor(state, 'Heavy Warhorse', 6, 5, ['type:animal']);
    state = mountSpawn.state;
    const baseMountDnd = getDnD35EntityData(state, mountSpawn.entityId);
    state = setDnD35EntityData(state, mountSpawn.entityId, {
      ...baseMountDnd,
      sizeCategory: 'large',
      abilityScores: {
        ...baseMountDnd.abilityScores,
        int: { ...baseMountDnd.abilityScores.int, base: 2 }
      }
    });
    state = bindTamedOrPurchasedBeastToMaster(state, playerId, mountSpawn.entityId, {
      isPurchasedDomestic: true,
      generalPurpose: 'combat_riding',
      saddleKind: 'military'
    });
    const acpStandardMod = computeRideCheckModifier(state, playerId, mountSpawn.entityId, 'guide_with_knees');
    const acpFastMountMod = computeRideCheckModifier(state, playerId, mountSpawn.entityId, 'fast_mount_dismount');
    expect(acpFastMountMod.breakdown).toContain('ACP -3');
    expect(acpStandardMod.breakdown).not.toContain('ACP ');
    expect(acpStandardMod.modifier - acpFastMountMod.modifier).toBe(3);

    // Audit #2: Mounted Cover (+4 Cover AC, blocks melee & spells) vs Epic Attack from Cover (+2 Cover AC, allows melee & spells)
    state = prepareSpellIntoSlot(state, playerId, 'druid', 'cure_light_wounds', 'general', 1);
    const preCoverDnd = getDnD35EntityData(state, playerId);
    state = setDnD35EntityData(state, playerId, {
      ...preCoverDnd,
      skillRanks: { ...preCoverDnd.skillRanks, ride: 70 }
    });
    const baseAcBreakdown = evaluateDnD35eEntityDAG(state, playerId)!.dagResult.acBreakdown;
    const pPos = getComponent(state, playerId, ComponentType.Position) as PositionComponent;
    const enemySpawn = spawnTestActor(state, 'Arena Goblin', pPos.x + 1, pPos.y, [], 'monster');
    state = enemySpawn.state;

    initRNG(77);
    const fullCoverRes = executeRideMountTask(state, playerId, mountSpawn.entityId, 'cover');
    expect(fullCoverRes.success).toBe(true);
    state = fullCoverRes.state;
    const coverAcBreakdown = evaluateDnD35eEntityDAG(state, playerId)!.dagResult.acBreakdown;
    expect(coverAcBreakdown.fullAC).toBe(baseAcBreakdown.fullAC + 4);
    expect(coverAcBreakdown.touchAC).toBe(baseAcBreakdown.touchAC + 4);
    expect(coverAcBreakdown.flatFootedAC).toBe(baseAcBreakdown.flatFootedAC + 4);

    // Standard mounted cover blocks melee attacks & spellcasting
    const blockedAttack = resolveDnD35eMeleeAttack(state, {
      type: IntentType.MeleeAttack,
      entityId: playerId,
      defenderId: enemySpawn.entityId
    });
    expect(blockedAttack.success).toBe(false);

    const blockedSpell = executeDnD35eSpellCast(state, playerId, { x: pPos.x, y: pPos.y }, {
      classId: 'druid',
      spellId: 'cure_light_wounds',
      spellLevel: 1
    });
    expect(blockedSpell.success).toBe(false);

    // Emerging from cover removes the +4 Cover AC modifier and unblocks melee attacks & spellcasting
    state = clearActorMountedCover(state, playerId, mountSpawn.entityId);
    expect(evaluateDnD35eEntityDAG(state, playerId)!.dagResult.acBreakdown.fullAC).toBe(baseAcBreakdown.fullAC);
    const unblockedSpell = executeDnD35eSpellCast(state, playerId, { x: pPos.x, y: pPos.y }, {
      classId: 'druid',
      spellId: 'cure_light_wounds',
      spellLevel: 1
    });
    expect(unblockedSpell.success).toBe(true);
    state = unblockedSpell.state;

    // Fast mount -> enter Cover -> Fast dismount clears mounted cover AC automatically
    state = executeRideMountTask(state, playerId, mountSpawn.entityId, 'fast_mount_dismount').state;
    expect(getComponent(state, mountSpawn.entityId, ComponentType.ControllerLink)?.isMountedByController).toBe(true);
    state = executeRideMountTask(state, playerId, mountSpawn.entityId, 'cover').state;
    expect(evaluateDnD35eEntityDAG(state, playerId)!.dagResult.acBreakdown.fullAC).toBe(baseAcBreakdown.fullAC + 4);
    state = executeRideMountTask(state, playerId, mountSpawn.entityId, 'fast_mount_dismount').state;
    expect(getComponent(state, mountSpawn.entityId, ComponentType.ControllerLink)?.isMountedByController).toBe(false);
    expect(evaluateDnD35eEntityDAG(state, playerId)!.dagResult.acBreakdown.fullAC).toBe(baseAcBreakdown.fullAC);

    // Epic Attack from Cover (Ride DC 60): +2 Cover AC and allows attacks & spells
    const epicCoverRes = executeRideMountTask(state, playerId, mountSpawn.entityId, 'attack_from_cover');
    expect(epicCoverRes.success).toBe(true);
    state = epicCoverRes.state;
    expect(evaluateDnD35eEntityDAG(state, playerId)!.dagResult.acBreakdown.fullAC).toBe(baseAcBreakdown.fullAC + 2);
    const allowedEpicAttack = resolveDnD35eMeleeAttack(
      state,
      {
        type: IntentType.MeleeAttack,
        entityId: playerId,
        defenderId: enemySpawn.entityId
      },
      { skipActionBudgetCheck: true }
    );
    expect(allowedEpicAttack.success).toBe(true);
    state = allowedEpicAttack.state;

    // Audit #4: assignSettlementRole authority guard blocks broken-loyalty residents while allowing loyal residents
    state = foundOrBindAreaSettlement(state, { name: 'Redbrook Bastion' }).state;
    const disloyalRes = spawnTestActor(state, 'Mutinous Clerk', 4, 6, ['role:resident']);
    state = disloyalRes.state;
    state = adjustDirectedSocialAxis(state, disloyalRes.entityId, playerId, RelationshipAxisKey.Loyalty, -45);
    state = assignSettlementRole(state, 'shopkeeper', disloyalRes.entityId, true, state.currentAreaId, playerId);
    expect(resolveAreaSettlement(state, state.currentAreaId)?.assignedShopkeeperIds).not.toContain(
      disloyalRes.entityId
    );

    const loyalRes = spawnTestActor(state, 'Loyal Quartermaster', 5, 6, ['role:resident']);
    state = loyalRes.state;
    state = adjustDirectedSocialAxis(state, loyalRes.entityId, playerId, RelationshipAxisKey.Loyalty, 65);
    state = assignResidentOccupation(state, playerId, loyalRes.entityId, 'farmer').state;
    state = assignSettlementRole(state, 'shopkeeper', loyalRes.entityId, true, state.currentAreaId, playerId);
    expect(resolveAreaSettlement(state, state.currentAreaId)?.assignedShopkeeperIds).toContain(loyalRes.entityId);

    // Audit #5: Interactive UI controls render in HomesteadModal & DnD35eSheetCompanionsTab
    const gambitCohort = spawnTestActor(state, 'Seraphina Cohort', 7, 5);
    state = gambitCohort.state;
    state = updateControllerLink(state, gambitCohort.entityId, {
      controllerEntityId: playerId,
      tags: ['cohort']
    });
    state = adjustDirectedSocialAxis(state, gambitCohort.entityId, playerId, RelationshipAxisKey.Loyalty, 65);
    state = setCompanionGambits(state, playerId, gambitCohort.entityId, [
      {
        id: 'threshold_rule',
        enabled: true,
        when: 'self_hp_below',
        threshold: 50,
        then: 'retreat_to_leader'
      }
    ]).state;

    const modalOpenState: GameState = { ...state, uiMode: UIMode.Homestead };
    uiStore.syncFromPresenter(modalOpenState, false, new Set([PresentationDomain.Modals, PresentationDomain.HUD]));
    const modalHtml = renderToString(<HomesteadModal />);
    expect(modalHtml).toContain('Job Priorities (0–9):');
    expect(modalHtml).toContain('Farming: ');
    expect(modalHtml).toContain('title="Increase Farming priority for Loyal Quartermaster"');
    expect(modalHtml).toContain('title="Increase Farming priority for Seraphina Cohort"');
    expect(modalHtml).toContain('Gambit 1 HP threshold');
    expect(modalHtml).toContain('25%');
    expect(modalHtml).toContain('75%');

    const sheetHtml = renderToString(<DnD35eSheetCompanionsTab state={modalOpenState} playerId={playerId} />);
    expect(sheetHtml).toContain('Teach Trick');
    expect(sheetHtml).toContain('Train Purpose');
    expect(sheetHtml).toContain('Push (DC 25)');
    expect(sheetHtml).toContain('Mount Cover (+4 AC, DC 15)');
    expect(sheetHtml).toContain('Attack from Cover (+2 AC, DC 60)');
    expect(sheetHtml).toContain('Emerge from Cover');
  });
});
