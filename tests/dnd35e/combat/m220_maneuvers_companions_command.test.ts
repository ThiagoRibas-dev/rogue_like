import { describe, expect, test } from 'bun:test';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { addComponent, createEntity, getComponent } from '../../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../../src/core/rng.ts';
import { getFeatTargetOptions } from '../../../src/rendering/ui/cartridges/dnd35e/DnD35eSharedFeatsStep.tsx';
import { DnD35eSharedManeuversStep } from '../../../src/rendering/ui/cartridges/dnd35e/DnD35eSharedManeuversStep.tsx';
import { evaluateDnD35eEntityDAG } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import {
  applyCharacterCreationToPlayer,
  applyLevelUpToActor
} from '../../../src/rulesets/dnd35e/character_builder.ts';
import {
  computeClassInitiatorLevel,
  syncActorTacticalDecksAndDelayedBuffer
} from '../../../src/rulesets/dnd35e/combat/initiator.ts';
import {
  computeHandleAnimalCheckContext,
  evaluateMountEligibility,
  evaluateTeamworkBenefitMembership,
  executeRideMountTask,
  grantTemporarySpellTrickToAnimal,
  handleAnimalKnownTrickCheck,
  isRiderInFullMountCover,
  isTribeOrFollowerMember,
  resolveCrewAndVesselCommandCheck,
  resolveLeadershipCohortAndFollowers,
  resolveRallyCheckAndCommandRange,
  resolveWildEmpathyCheck,
  selectClassCompanionBonusTrick,
  syncMountedPositionAndMovementState,
  triggerCompanionCoordinatedAttackCoupling,
  tryMountedCombatReactiveHitNegation
} from '../../../src/rulesets/dnd35e/command_authority.ts';
import {
  acquireOrReplaceMonstrousOrMountCompanion,
  activateFeatLevelSummonUnit,
  evaluateCohortEligibilityForMaster,
  manifestPowerFromCompanionPpReserve,
  mirrorSpellOrEffectAcrossCompanionBond,
  recruitCohortForMaster,
  resolveExaltedCompanionEffectiveLevel,
  syncActorCompanionsAndFamiliars
} from '../../../src/rulesets/dnd35e/companions.ts';
import {
  DMG_LEADERSHIP_TABLE,
  DND35E_COMMAND_AUTHORITY_MATRIX
} from '../../../src/rulesets/dnd35e/constants/leadership.constants.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { updateControllerLink } from '../../../src/systems/companion_commands.system.ts';
import {
  ComponentType,
  type TacticalDeckComponent
} from '../../../src/types/components.types.ts';
import { buildGameState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';

describe('Milestone 220 — Tasks 220.4, 220.5 & 220.6 (Unified Maneuver Feat Picker, Multiclass IL, Tier 3 Authority, Companions, Mounts & Group Command)', () => {
  test('Task 220.4: Unified Maneuver-Granting Feat Picker & Tome of Battle p. 39 Multiclass Initiator Level', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign);
    expect(sys).not.toBeNull();

    // 1. Martial Study / Martial Stance no longer use the flat dropdown in DnD35eSharedFeatsStep
    const martialStudyDef = sys!.feats['martial_study'];
    expect(martialStudyDef).toBeDefined();
    const flatOptions = getFeatTargetOptions(martialStudyDef!, sys!);
    expect(flatOptions).toEqual([]);

    // 2. Tome of Battle p. 39 Multiclass Initiator Level (computeClassInitiatorLevel)
    // Warblade 4 / Crusader 2 (totalHD = 6):
    // - Warblade IL = 4 + floor((6 - 4) / 2) = 5 (max 3rd-level maneuvers)
    // - Crusader IL = 2 + floor((6 - 2) / 2) = 4 (max 2nd-level maneuvers)
    const multiclassTracks = [
      {
        trackId: 'warblade',
        trackCategory: 'pc' as const,
        levels: 4,
        hitDieSides: 12,
        babCurve: 'full' as const,
        fortCurve: 'good' as const,
        refCurve: 'poor' as const,
        willCurve: 'poor' as const,
        skillPointsPerLevel: 4
      },
      {
        trackId: 'crusader',
        trackCategory: 'pc' as const,
        levels: 2,
        hitDieSides: 10,
        babCurve: 'full' as const,
        fortCurve: 'good' as const,
        refCurve: 'poor' as const,
        willCurve: 'good' as const,
        skillPointsPerLevel: 4
      }
    ];
    expect(computeClassInitiatorLevel(multiclassTracks, 'warblade')).toBe(5);
    expect(computeClassInitiatorLevel(multiclassTracks, 'crusader')).toBe(4);

    // Non-adept Fighter 4 / Warblade 1 (totalHD = 5):
    // - Warblade IL = 1 + floor((5 - 1) / 2) = 3
    // - Pure Fighter 6 non-adept Martial Study IL = 0 + floor(6 / 2) = 3
    const fighterWarbladeTracks = [
      {
        trackId: 'fighter',
        trackCategory: 'pc' as const,
        levels: 4,
        hitDieSides: 10,
        babCurve: 'full' as const,
        fortCurve: 'good' as const,
        refCurve: 'poor' as const,
        willCurve: 'poor' as const,
        skillPointsPerLevel: 2
      },
      {
        trackId: 'warblade',
        trackCategory: 'pc' as const,
        levels: 1,
        hitDieSides: 12,
        babCurve: 'full' as const,
        fortCurve: 'good' as const,
        refCurve: 'poor' as const,
        willCurve: 'poor' as const,
        skillPointsPerLevel: 4
      }
    ];
    expect(computeClassInitiatorLevel(fighterWarbladeTracks, 'warblade')).toBe(3);
    expect(
      computeClassInitiatorLevel(
        [
          {
            trackId: 'fighter',
            trackCategory: 'pc' as const,
            levels: 6,
            hitDieSides: 10,
            babCurve: 'full' as const,
            fortCurve: 'good' as const,
            refCurve: 'poor' as const,
            willCurve: 'poor' as const,
            skillPointsPerLevel: 2
          }
        ],
        'martial_study'
      )
    ).toBe(3);

    // 3. DnD35eSharedManeuversStep renders multiple Martial Study feats + multiclass class-deck binding selector
    let updatedFeatsCapture: string[] = [];
    let updatedBindingsCapture: Readonly<Record<string, string>> = {};
    const html = renderToString(
      h(DnD35eSharedManeuversStep, {
        sys: sys!,
        classDef: sys!.classes['crusader']!,
        initiatorLevel: 5,
        maneuverSlots: 1,
        stanceSlots: 0,
        canSwapManeuver: false,
        priorKnownManeuvers: ['crusaders_strike'],
        priorKnownStances: ['martial_spirit'],
        selectedManeuvers: ['vanguard_strike'],
        selectedStances: [],
        selectedFeats: ['martial_study:mountain_hammer', 'martial_study'],
        onUpdateSelectedFeats: (next) => {
          updatedFeatsCapture = next;
        },
        adeptClassOptions: [
          { classId: 'warblade', className: 'Warblade', initiatorLevel: 5 },
          { classId: 'crusader', className: 'Crusader', initiatorLevel: 4 }
        ],
        featManeuverClassBindings: { mountain_hammer: 'crusader' },
        onUpdateFeatManeuverClassBindings: (next) => {
          updatedBindingsCapture = next;
        },
        buildPrereqContext: () => ({
          abilities: { str: 14, dex: 14, con: 14, int: 12, wis: 10, cha: 10 },
          bab: 5,
          feats: ['martial_study:mountain_hammer', 'martial_study'],
          skillRanks: {},
          classLevels: { warblade: 4, crusader: 2 },
          characterLevel: 6,
          size: 'medium',
          initiatorLevel: 5,
          knownManeuvers: ['crusaders_strike', 'vanguard_strike'],
          knownStances: ['martial_spirit']
        }),
        onUpdateSelections: () => {}
      })
    );
    expect(html).toContain('Martial Study');
    expect(html).toContain('Mountain Hammer');
    expect(html).toContain('Crusader (IL 4)');
    expect(html).toContain('Clear Feat');
    expect(updatedFeatsCapture).toEqual([]);
    expect(updatedBindingsCapture).toEqual({});

    // 4. Authentic applyCharacterCreationToPlayer + applyLevelUpToActor multiclass hydration (knownManeuversByClass & featManeuverClassBindings)
    const campaignForBuilder = loadCampaignFromDisk('dnd35e-crypt');
    let bState = buildGameState(campaignForBuilder);
    const pId = bState.entities.find((eid) => getComponent(bState, eid, ComponentType.Player) !== undefined)!;
    bState = applyCharacterCreationToPlayer(bState, pId, {
      raceId: 'human',
      classId: 'fighter',
      alignment: 'NG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 28,
      baseAbilityScores: { str: 16, dex: 14, con: 14, int: 12, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { climb: 4, jump: 4 },
      selectedFeats: ['power_attack', 'improved_initiative', 'toughness'],
      knownSpells: [],
      equipmentPackageId: 'martial_vanguard'
    });
    const crusaderLvl2 = applyLevelUpToActor(bState, pId, {
      classId: 'crusader',
      hpMethod: 'average',
      addedSkillRanks: { concentration: 1 },
      selectedFeats: [],
      selectedManeuvers: [
        'crusaders_strike',
        'vanguard_strike',
        'douse_the_flames',
        'leading_the_attack',
        'stone_bones'
      ],
      selectedStances: ['martial_spirit']
    });
    expect(crusaderLvl2.errorReason).toBeUndefined();
    expect(crusaderLvl2.success).toBe(true);
    bState = crusaderLvl2.state;
    const crusaderLvl3 = applyLevelUpToActor(bState, pId, {
      classId: 'crusader',
      hpMethod: 'average',
      addedSkillRanks: { concentration: 1 },
      selectedFeats: ['blind_fight']
    });
    expect(crusaderLvl3.errorReason).toBeUndefined();
    expect(crusaderLvl3.success).toBe(true);
    bState = crusaderLvl3.state;
    // Fighter 2 / Crusader 2 (totalHD 4) -> Crusader IL = 2 + floor(2/2) = 3 (Max Lv 2 -> Mountain Hammer legal via Fighter Bonus feat!)
    const fighterLvl4 = applyLevelUpToActor(bState, pId, {
      classId: 'fighter',
      hpMethod: 'average',
      addedSkillRanks: { climb: 1 },
      selectedFeats: ['martial_study:mountain_hammer'],
      featManeuverClassBindings: { mountain_hammer: 'crusader' }
    });
    expect(fighterLvl4.errorReason).toBeUndefined();
    expect(fighterLvl4.success).toBe(true);
    bState = fighterLvl4.state;
    const multiDnd = getDnD35EntityData(bState, pId);
    expect(multiDnd.knownManeuversByClass?.['crusader']).toContain('crusaders_strike');
    expect(multiDnd.featManeuverClassBindings?.['mountain_hammer']).toBe('crusader');
    const syncedState = syncActorTacticalDecksAndDelayedBuffer(bState, pId, multiDnd, sys!);
    const deckComp = getComponent(syncedState, pId, ComponentType.TacticalDeck) as
      | TacticalDeckComponent
      | undefined;
    expect(deckComp).toBeDefined();
    expect(
      Object.values(deckComp!.decks).some((d) => d.knownIds.includes('mountain_hammer'))
    ).toBe(true);
  });

  test('Task 220.5: Tier 3 JSON Authority, Declarative Mount Tasks, Cohort Grant Profiles, Familiars/Psicrystals, Bond Mirroring, PP Reserve & Summon Ladders', () => {
    initRNG('m220-task-220-5');
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    let state = buildGameState(campaign);

    // 1. Tier 3 JSON Command Authority & Leadership Table
    expect(Object.keys(DND35E_COMMAND_AUTHORITY_MATRIX.tricks ?? {}).length).toBe(13);
    expect(Object.keys(DND35E_COMMAND_AUTHORITY_MATRIX.mountTasks ?? {}).length).toBe(17);
    expect(DMG_LEADERSHIP_TABLE.length).toBe(25);
    expect(DND35E_COMMAND_AUTHORITY_MATRIX.mountTasks?.['spur_mount']?.spurExponentialDamage).toBe(true);
    expect(
      DND35E_COMMAND_AUTHORITY_MATRIX.mountTasks?.['fast_mount_dismount']?.togglesMountedState
    ).toBe(true);

    // 2. Cohort Grant Profile & Recruitment Lifecycle
    const [s1, masterId] = createEntity(state);
    state = addComponent(s1, masterId, { type: ComponentType.Position, x: 3, y: 3, z: 0 });
    state = addComponent(state, masterId, {
      type: ComponentType.Fighter,
      hp: 60,
      maxHp: 60,
      attack: 8,
      defense: 18,
      level: 10,
      xp: 0,
      xpGiven: 0
    });
    const baseMaster = getDnD35EntityData(state, masterId);
    state = setDnD35EntityData(state, masterId, {
      ...baseMaster,
      feats: ['leadership'],
      tracks: [
        {
          trackId: 'paladin',
          trackCategory: 'pc',
          levels: 10,
          hitDieSides: 10,
          babCurve: 'full',
          fortCurve: 'good',
          refCurve: 'poor',
          willCurve: 'poor',
          skillPointsPerLevel: 2
        }
      ],
      companions: [
        {
          id: 'raven_fam',
          raceId: 'raven',
          tags: ['familiar']
        }
      ]
    });

    // Sync familiar and verify familiars.json masterModifiers (+3 Appraise for raven)
    state = syncActorCompanionsAndFamiliars(state, masterId);
    const masterAfterFam = getDnD35EntityData(state, masterId);
    expect(
      (masterAfterFam.statModifiers ?? []).some((m) => m.sourceId.startsWith('familiar:raven:'))
    ).toBe(true);
    const famEntId = masterAfterFam.companions?.find((c) => c.id === 'raven_fam')?.entityId as
      | import('../../../src/types/game-state.types.ts').EntityId
      | undefined;
    expect(famEntId).toBeDefined();

    // Share Spells bond effect mirroring
    const mirrorRes = mirrorSpellOrEffectAcrossCompanionBond(
      state,
      masterId,
      famEntId!,
      'shield_of_faith',
      5,
      10
    );
    expect(mirrorRes.mirrored).toBe(true);
    state = mirrorRes.state;

    // Companion PP reserve manifestation
    const famDnd = getDnD35EntityData(state, famEntId!);
    state = setDnD35EntityData(state, famEntId!, {
      ...famDnd,
      scalingPools: { ...(famDnd.scalingPools ?? {}), companion_pp_reserve: 7 }
    });
    const ppRes = manifestPowerFromCompanionPpReserve(state, masterId, famEntId!, 3);
    expect(ppRes.success).toBe(true);
    expect(ppRes.remainingCompanionPp).toBe(4);
    state = ppRes.state;

    // Exalted Companion effective level selection
    const exaltedLvl = resolveExaltedCompanionEffectiveLevel(10, 4);
    expect(exaltedLvl.eligible).toBe(true);
    expect(exaltedLvl.adjustedEffectiveLevel).toBe(6);

    // Recruit Cohort for Master
    const cohortRecruit = recruitCohortForMaster(state, masterId, 'human', 'cleric', {
      requestedCohortLevel: 7,
      name: 'Brother Aldous'
    });
    expect(cohortRecruit.recruited).toBe(true);
    expect(cohortRecruit.effectiveCohortEcl).toBeLessThanOrEqual(8);
    state = cohortRecruit.state;

    // Second cohort blocked by default maxActiveCohorts = 1
    const secondEligibility = evaluateCohortEligibilityForMaster(
      getDnD35EntityData(state, masterId),
      getDnD35EntityData(state, cohortRecruit.cohortEntityId!),
      getDnD35SystemContent(campaign)!
    );
    expect(secondEligibility.hasCohortGrant).toBe(true);
    expect(secondEligibility.eligible).toBe(false);

    // Feat-level summon ladder activation
    const summonRes = activateFeatLevelSummonUnit(
      state,
      masterId,
      {
        poolId: 'Rashemi_Elemental_Summoning',
        usesPerDay: 2,
        rechargePoolCost: 1,
        durationRoundsPerLevel: 1,
        tiersByMinLevel: [{ minLevel: 1, raceId: 'wolf' }]
      },
      2,
      10
    );
    expect(summonRes.summoned).toBe(true);
    expect(summonRes.remainingDailyUses).toBe(1);
    expect(summonRes.entityIds.length).toBe(1);
    state = summonRes.state;

    // Monstrous / Mount companion acquisition
    const mountAcq = acquireOrReplaceMonstrousOrMountCompanion(state, masterId, {
      id: 'paladin_warhorse',
      raceId: 'wolf',
      tags: ['special_mount', 'mount']
    });
    expect(mountAcq.entityId).toBeDefined();
  });

  test('Task 220.6: Handle Animal & Wild Empathy, Ride & Mounted Combat Lifecycle, Cross-Actor Projection & Group Command', () => {
    initRNG('m220-task-220-6');
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    let state = buildGameState(campaign);
    const [s1, leaderId] = createEntity(state);
    const [s2, mountId] = createEntity(s1);
    const [s3, enemyId] = createEntity(s2);
    state = addComponent(s3, leaderId, { type: ComponentType.Position, x: 5, y: 5, z: 0 });
    state = addComponent(state, mountId, { type: ComponentType.Position, x: 5, y: 5, z: 0 });
    state = addComponent(state, enemyId, { type: ComponentType.Position, x: 6, y: 5, z: 0 });
    state = addComponent(state, leaderId, {
      type: ComponentType.Fighter,
      hp: 80,
      maxHp: 80,
      attack: 12,
      defense: 20,
      level: 12,
      xp: 0,
      xpGiven: 0
    });
    state = addComponent(state, mountId, {
      type: ComponentType.Fighter,
      hp: 45,
      maxHp: 45,
      attack: 6,
      defense: 16,
      level: 6,
      xp: 0,
      xpGiven: 0
    });
    state = addComponent(state, enemyId, {
      type: ComponentType.Fighter,
      hp: 30,
      maxHp: 30,
      attack: 5,
      defense: 15,
      level: 5,
      xp: 0,
      xpGiven: 0
    });

    const leaderDnd = getDnD35EntityData(state, leaderId);
    state = setDnD35EntityData(state, leaderId, {
      ...leaderDnd,
      sizeCategory: 'medium',
      feats: ['leadership', 'mounted_combat'],
      skillRanks: { handle_animal: 10, ride: 14, diplomacy: 10 },
      tracks: [
        {
          trackId: 'druid',
          trackCategory: 'pc',
          levels: 12,
          hitDieSides: 8,
          babCurve: 'three_quarters',
          fortCurve: 'good',
          refCurve: 'poor',
          willCurve: 'good',
          skillPointsPerLevel: 4
        }
      ],
      scalingPools: { animal_companion_effective_level: 12 },
      statModifiers: [
        {
          targetStat: 'companion_trick_slots',
          bonusType: 'untyped',
          value: 2,
          sourceId: 'bonus_tricks_feat'
        },
        {
          targetStat: 'leadership_score',
          bonusType: 'untyped',
          value: 15,
          sourceId: 'epic_command_aura'
        },
        {
          targetStat: 'follower_capacity',
          bonusType: 'untyped',
          value: 5,
          sourceId: 'banner_of_followers'
        },
        {
          targetStat: 'command_range_ft',
          bonusType: 'competence',
          value: 30,
          sourceId: 'voice_of_command'
        },
        {
          targetStat: 'command_range_ft',
          bonusType: 'competence',
          value: 20,
          sourceId: 'duplicate_competence_aura'
        },
        {
          targetStat: 'ac',
          bonusType: 'dodge',
          value: 2,
          sourceId: 'mounted_dodge_stance',
          condition: {
            selfTagsAll: ['mounted:true']
          }
        }
      ]
    });

    const mountDnd = getDnD35EntityData(state, mountId);
    state = setDnD35EntityData(state, mountId, {
      ...mountDnd,
      sizeCategory: 'large',
      creatureType: 'animal',
      anatomyBodyPlan: 'quadruped'
    });
    state = updateControllerLink(state, mountId, {
      controllerEntityId: leaderId,
      role: 'companion',
      tags: ['animal_companion', 'mount', 'war_trained'],
      trainedTricks: ['attack', 'come', 'defend']
    });

    // 1. Handle Animal trick capacity modifiers, bonus trick selection & temporary spell trick
    const haCtx = computeHandleAnimalCheckContext(state, leaderId, mountId);
    expect(haCtx.maxTrickSlots).toBeGreaterThan(8);
    const bonusTrickSel = selectClassCompanionBonusTrick(state, leaderId, mountId, 'heel');
    expect(bonusTrickSel.selected).toBe(true);
    state = bonusTrickSel.state;

    state = grantTemporarySpellTrickToAnimal(state, mountId, 'perform');
    const tempTrickExec = handleAnimalKnownTrickCheck(state, leaderId, mountId, 'perform');
    expect(tempTrickExec.roll).toBeGreaterThan(0);
    state = tempTrickExec.state;

    // 2. Wild Empathy check (animal & low-Int magical beast taxonomy + 10-round timing)
    const wildEmp = resolveWildEmpathyCheck(state, leaderId, mountId, {
      startingAttitude: 'unfriendly',
      forcedD20Roll: 15
    });
    expect(wildEmp.eligibleTarget).toBe(true);
    expect(wildEmp.synergyBonus).toBe(2);
    expect(wildEmp.requiredDurationRounds).toBe(10);
    expect(wildEmp.attitudeImproved).toBe(true);

    // 3. Ride eligibility, fast mount, mounted:true selfTag projection & Mounted Combat reactive negation
    const elig = evaluateMountEligibility(state, leaderId, mountId);
    expect(elig.eligible).toBe(true);

    const fastMountRes = executeRideMountTask(state, leaderId, mountId, 'fast_mount_dismount');
    state = fastMountRes.state;

    const syncMountRes = syncMountedPositionAndMovementState(state, leaderId, mountId, 20);
    expect(syncMountRes.riderRestrictedToSingleMeleeAttack).toBe(true);
    state = syncMountRes.state;

    const riderDagWhileMounted = evaluateDnD35eEntityDAG(state, leaderId);
    expect(riderDagWhileMounted?.selfTags).toContain('mounted:true');

    const negationRes = tryMountedCombatReactiveHitNegation(state, leaderId, mountId, 15, {
      forcedD20Roll: 18
    });
    expect(negationRes.triggered).toBe(true);
    expect(negationRes.negatedHit).toBe(true);
    state = negationRes.state;

    // Cover & Reflex bonus check (guaranteed success with Ride >= 14 vs DC 15)
    const coverRes = executeRideMountTask(state, leaderId, mountId, 'cover');
    expect(coverRes.success).toBe(true);
    state = coverRes.state;
    expect(isRiderInFullMountCover(state, leaderId)).toBe(true);

    // 4. Cross-Actor Coupling, Crew Command, Epic Leadership 26+, Rally, Teamwork Benefit & Tribe Membership
    const coupling = triggerCompanionCoordinatedAttackCoupling(state, leaderId, enemyId);
    expect(coupling.coupledCompanionIds).toContain(mountId);
    expect(coupling.grantedAttackBonus).toBe(2);

    const crewCheck = resolveCrewAndVesselCommandCheck(
      state,
      leaderId,
      [mountId],
      8,
      4,
      15,
      10
    );
    expect(crewCheck.success).toBe(true);

    const leadershipSummary = resolveLeadershipCohortAndFollowers(state, leaderId);
    expect(leadershipSummary.breakdown.effectiveFollowerScore).toBeGreaterThan(25);
    expect(leadershipSummary.followerCapsByLevel[0]!.maxCount).toBeGreaterThan(140);

    // Verify rally obeys 18-type stacking (competence 30 + competence 20 = 30, NOT 50 -> total 60 ft) and clears fear conditions
    state = setDnD35EntityData(state, mountId, {
      ...getDnD35EntityData(state, mountId),
      conditions: ['shaken', 'prone']
    });
    const rallyRes = resolveRallyCheckAndCommandRange(
      state,
      leaderId,
      [mountId],
      30,
      15,
      12
    );
    expect(rallyRes.effectiveCommandRangeFt).toBe(60);
    expect(rallyRes.success).toBe(true);
    expect(rallyRes.ralliedAllyIds).toContain(mountId);
    expect(getDnD35EntityData(rallyRes.state, mountId).conditions).toEqual(['prone']);

    const teamwork = evaluateTeamworkBenefitMembership(
      state,
      leaderId,
      [mountId],
      'handle_animal',
      8,
      0
    );
    expect(teamwork.teamEligible).toBe(true);
    expect(teamwork.eligibleMemberIds).toContain(mountId);

    state = updateControllerLink(state, mountId, {
      tags: ['animal_companion', 'mount', 'tribe_member']
    });
    expect(isTribeOrFollowerMember(state, leaderId, mountId)).toBe(true);
  });
});
