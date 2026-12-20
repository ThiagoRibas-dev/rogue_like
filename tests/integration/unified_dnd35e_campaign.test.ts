import { describe, expect, test } from 'bun:test';
import { MerchantBuybackRejectionReason } from '../../src/constants/macro_world.constants.ts';
import { CONSOLE_CONCEALMENT_TAG, CONSOLE_INSPECTION_SENSE_TAG } from '../../src/constants/protocol_keys.constants.ts';
import { addComponent, getComponent, getPlayerEntityId, removeComponent } from '../../src/core/ecs/ecs_core.ts';
import { createDefaultMemoryComponent } from '../../src/core/ecs/ecs_display.ts';
import { spawnItem } from '../../src/core/ecs/ecs_item_promoter.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { upsertPropertyOverlayLayer } from '../../src/core/ecs/property_overlay.ts';
import { initRNG } from '../../src/core/rng.ts';
import { deserializeGameState, serializeGameState } from '../../src/core/save.ts';
import { validateCampaign } from '../../src/editor/campaign_validator.ts';
import { tickHeadlessTurn } from '../../src/editor/simulation/narrative_fuzzer.ts';
import { generateContinentalMacroWorld } from '../../src/map/worldgen_continent.ts';
import { applyCharacterCreationToPlayer } from '../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { applyLevelUpToActor } from '../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import { executeDnD35eSpellCast } from '../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { collectActorSubTargetCandidates } from '../../src/rulesets/dnd35e/magic/spell_subtarget.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import {
  confiscateJurisdictionItems,
  getActiveBountiesForActor,
  inspectActorForContraband,
  resolveGuardBountySettlement
} from '../../src/systems/crime.system.ts';
import { addEntityCurrency } from '../../src/systems/currency.system.ts';
import {
  buildLegacySummaryDTO,
  evaluateCampaignEndConditions,
  triggerVoluntaryRetirement
} from '../../src/systems/ending/end_condition.system.ts';
import {
  applyPastureHusbandryCatchUp,
  assignLivestockToPasture,
  createPastureZone
} from '../../src/systems/labor/pasture.system.ts';
import {
  foundOrBindAreaSettlement,
  resolveActorPrimarySettlement,
  setSettlementRank,
  toggleSettlementPolicy
} from '../../src/systems/labor/settlement.system.ts';
import { generateLegendsWorldSync } from '../../src/systems/macro/legends_simulator.ts';
import { advanceMacroWorldTicks, buildMacroSimContext } from '../../src/systems/macro/macro_world.system.ts';
import {
  adoptOrSwitchPatronDeity,
  atonePenanceAtAltar,
  collectActiveDeityFavorBoons,
  recordDeityFavorDelta
} from '../../src/systems/religion.system.ts';
import { resolveAllDeities, resolveMergedDeitiesForCampaign } from '../../src/systems/religion/deity_registry.ts';
import { createHousehold } from '../../src/systems/social/household.system.ts';
import { addOrUpdateSocialBond } from '../../src/systems/social/social_graph.system.ts';
import {
  ComponentType,
  type InventoryComponent,
  type ItemComponent,
  type MemoryComponent,
  type PositionComponent,
  type ReligionComponent,
  type StatusEffectsComponent
} from '../../src/types/components.types.ts';
import { UIMode, type EntityId, type GameState } from '../../src/types/game-state.types.ts';
import { evaluateMerchantBuybackEligibility } from '../../src/utils/trade.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function giveItemToActor(
  state: GameState,
  actorId: EntityId,
  itemId: string
): { state: GameState; itemEntityId: EntityId } {
  const [s1, itemEntityId] = spawnItem(state, itemId, 0, 0);
  const inv = getComponent(s1, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  const s2 = addComponent(s1, actorId, {
    type: ComponentType.Inventory,
    items: [...(inv?.items ?? []), itemEntityId],
    capacity: inv?.capacity ?? 40
  });
  return { state: s2, itemEntityId };
}

function buildAuthenticLevel4Sorcerer(state: GameState, playerId: EntityId): GameState {
  let next = applyCharacterCreationToPlayer(state, playerId, {
    characterName: 'Lyra Vance',
    raceId: 'human',
    classId: 'sorcerer',
    alignment: 'LG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 32,
    baseAbilityScores: { str: 10, dex: 14, con: 12, int: 12, wis: 10, cha: 16 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { bluff: 4, concentration: 4, spellcraft: 4 },
    selectedFeats: ['combat_casting', 'improved_initiative'],
    knownSpells: ['magic_missile', 'mage_armor'],
    equipmentPackageId: 'sorcerer_kit',
    deityId: 'bahamut'
  });

  const level2 = applyLevelUpToActor(next, playerId, {
    classId: 'sorcerer',
    hpMethod: 'average',
    addedSkillRanks: { bluff: 1, concentration: 1 },
    selectedFeats: []
  });
  expect(level2.success).toBe(true);
  next = level2.state;

  const level3 = applyLevelUpToActor(next, playerId, {
    classId: 'sorcerer',
    hpMethod: 'average',
    addedSkillRanks: { bluff: 1, concentration: 1 },
    selectedFeats: ['iron_will'],
    learnedSpells: ['shield']
  });
  expect(level3.success).toBe(true);
  next = level3.state;

  const level4 = applyLevelUpToActor(next, playerId, {
    classId: 'sorcerer',
    hpMethod: 'average',
    abilityScoreIncrease: 'cha',
    addedSkillRanks: { bluff: 1, concentration: 1 },
    selectedFeats: [],
    learnedSpells: ['invisibility']
  });
  expect(level4.success).toBe(true);
  return level4.state;
}

describe('Milestone 223 — Unified D&D 3.5e Flagship Campaign (Authentic Live Pipeline)', () => {
  test('Pillar 1 & Ring-2 Macro World: 80 areas, 6 authored cultural sites, civilized procedural factions, Legends determinism, and wild ecology', () => {
    const campaign = loadCampaignFromDisk('realms-of-shroudgarde');
    expect(Object.keys(campaign.areas).length).toBe(80);
    expect(campaign.rules.lifeSim?.intimacyMode).toBe('systemic_intimacy');
    expect(campaign.rules.macroWorld?.authoredSites?.length).toBe(6);

    const macroCtx = buildMacroSimContext(campaign);
    const civilizedFactions = ['citizens', 'ironhearth_clan', 'sylvanmere_court', 'saltwind_guild'];
    for (const civ of civilizedFactions) {
      expect(macroCtx.raiderFactionIds).not.toContain(civ);
    }

    const mw = campaign.rules.macroWorld!;
    const makeInput = (seed: number) => ({
      worldSeed: seed,
      worldName: campaign.manifest.name,
      width: mw.worldWidth ?? 32,
      height: mw.worldHeight ?? 32,
      historyYears: 20,
      siteCount: mw.siteCount ?? 14,
      tickIntervalTurns: mw.macroTickIntervalTurns ?? 100,
      enableWeatherFronts: mw.enableWeatherFronts ?? true,
      areaSiteBindings: mw.areaSiteBindings ?? {},
      context: macroCtx
    });

    // Verify continental worldgen authored sites, initial status, and procedural faction filtering
    const continental = generateContinentalMacroWorld(makeInput(22301));
    expect(continental.sites['site_shroudgarde']?.boundAreaId).toBe('shroudgarde_courtyard');
    expect(continental.sites['site_ironhearth']?.boundAreaId).toBe('ironhearth_hold');
    expect(continental.sites['site_sylvanmere']?.boundAreaId).toBe('sylvanmere_enclave');
    expect(continental.sites['site_hearthvale']?.boundAreaId).toBe('hearthvale_homestead');
    expect(continental.sites['site_saltwind']?.boundAreaId).toBe('saltwind_port');
    expect(continental.sites['site_moathouse']?.boundAreaId).toBe('moathouse_surface');
    expect(continental.sites['site_moathouse']?.status).toBe('ruined');

    const authoredSiteIds = new Set(mw.authoredSites!.map((s) => s.siteId));
    for (const site of Object.values(continental.sites)) {
      if (!authoredSiteIds.has(site.id)) {
        expect(civilizedFactions).toContain(site.factionId);
        expect(site.factionId).not.toBe('player');
      }
    }

    // Verify Legends multi-year simulation determinism across 3 seeds
    for (const seed of [22301, 22399, 777123]) {
      const runA = generateLegendsWorldSync(makeInput(seed));
      const runB = generateLegendsWorldSync(makeInput(seed));
      expect(Object.keys(runA.sites).sort()).toEqual(Object.keys(runB.sites).sort());
      expect(runA.legends.events.length).toBe(runB.legends.events.length);
      for (const siteId of authoredSiteIds) {
        expect(runA.sites[siteId]?.x).toBe(runB.sites[siteId]?.x);
        expect(runA.sites[siteId]?.y).toBe(runB.sites[siteId]?.y);
      }
    }

    // Advance macro world ticks and verify wild ecology populations remain active
    const legendsWorld = generateLegendsWorldSync(makeInput(22301));
    expect((legendsWorld.wildPopulations?.length ?? 0) > 0).toBe(true);
    const advanced = advanceMacroWorldTicks(legendsWorld, legendsWorld.currentTick + 3, macroCtx);
    expect(advanced.nextMacroWorld.currentTick).toBe(legendsWorld.currentTick + 3);
    expect((advanced.nextMacroWorld.wildPopulations?.length ?? 0) > 0).toBe(true);
  });

  test('Pillar 3 Religion & Validation: 38 merged deities, profane evil boons, validator 0 errors, and authentic Level 4 Sorcerer devotion/apostasy/atonement lifecycle', async () => {
    initRNG(22302);
    const campaign = loadCampaignFromDisk('realms-of-shroudgarde');
    const mergedFromCampaign = resolveMergedDeitiesForCampaign(campaign);
    expect(Object.keys(mergedFromCampaign).length).toBe(38);
    expect(mergedFromCampaign['pelor']).toBeDefined();
    expect(mergedFromCampaign['bahamut']).toBeDefined();
    expect(mergedFromCampaign['tiamat']?.allowedAlignments).toEqual(['LE', 'NE', 'CE']);
    expect(mergedFromCampaign['zuggtmoy_patron']).toBeDefined();

    // All 9 evil corpus deities grant profane (never sacred) boons
    const evilIds = ['doresain', 'tiamat', 'ilsensine', 'falazure', 'lolth', 'orcus', 'kurtulmak', 'garyx', 'afflux'];
    for (const evilId of evilIds) {
      const deity = mergedFromCampaign[evilId];
      expect(deity).toBeDefined();
      for (const tier of ['favored', 'chosen'] as const) {
        const mods = deity?.favorTierBoons?.[tier]?.dnd35eModifiers ?? [];
        expect(mods.length).toBeGreaterThan(0);
        for (const m of mods) {
          expect(m.bonusType).toBe('profane');
        }
      }
    }

    // Campaign validator passes with zero errors (including deity cross-reference checks)
    const validationReport = await validateCampaign(campaign);
    expect(validationReport.errors).toEqual([]);

    // Authentic character creation + level-up + patron devotion, boon, apostasy, and atonement
    let state = buildGameState(campaign, 22302);
    expect(Object.keys(resolveAllDeities(state)).length).toBe(38);
    const playerId = getPlayerEntityId(state)!;
    state = buildAuthenticLevel4Sorcerer(state, playerId);

    const adopted = adoptOrSwitchPatronDeity(state, playerId, 'bahamut');
    expect(adopted.success).toBe(true);
    state = adopted.state;

    const favoredRes = recordDeityFavorDelta(state, playerId, 65, 'Protected frontier refugees');
    expect(favoredRes.favorScore).toBeGreaterThanOrEqual(60);
    state = favoredRes.state;

    const boons = collectActiveDeityFavorBoons(state, playerId);
    expect(boons.length).toBeGreaterThan(0);

    // Switching to an allied deity (Bahamut -> Pelor) is not apostasy; switching to a rival (Pelor -> Nerull) triggers apostasy
    const alliedSwitch = adoptOrSwitchPatronDeity(state, playerId, 'pelor');
    expect(alliedSwitch.success).toBe(true);
    expect(alliedSwitch.wasApostasy).toBe(false);
    state = alliedSwitch.state;

    const apostasySwitch = adoptOrSwitchPatronDeity(state, playerId, 'nerull');
    expect(apostasySwitch.success).toBe(true);
    expect(apostasySwitch.wasApostasy).toBe(true);
    expect(apostasySwitch.apostasyFromDeityId).toBe('pelor');
    state = apostasySwitch.state;

    const relComp = getComponent(state, playerId, ComponentType.Religion) as ReligionComponent;
    expect(relComp.deityOrPatronId).toBe('nerull');

    state = addComponent(state, playerId, {
      ...relComp,
      penanceDebt: 20,
      taboosViolated: ['desecration']
    });
    const atoned = atonePenanceAtAltar(state, playerId, 20, 5);
    expect(atoned.success).toBe(true);
    expect(atoned.remainingPenanceDebt).toBe(0);
  });

  test('Pillar 3 Crime, Contraband & Live Invisibility Spell: dual-target item vs creature cast, L2 merchant/fence, L3 opposed skill check, IdentityMask isolation, see_invisibility pierce, extradimensional ward, and L1 bounty settlement', () => {
    initRNG(22303);
    let state = buildGameState(loadCampaignFromDisk('realms-of-shroudgarde'), 22303);
    state = { ...state, currentAreaId: 'saltwind_port' };
    const playerId = getPlayerEntityId(state)!;
    state = buildAuthenticLevel4Sorcerer(state, playerId);

    let miraId: EntityId;
    let inspectorId: EntityId;
    let fenceId: EntityId;
    [state, miraId] = spawnEntity(state, 'harbor_captain_mira', 2, 2);
    [state, inspectorId] = spawnEntity(state, 'customs_inspector_vance', 3, 2);
    [state, fenceId] = spawnEntity(state, 'kestrel_fence', 4, 2);

    const added = giveItemToActor(state, playerId, 'contraband_black_lotus');
    state = added.state;
    const itemEntityId = added.itemEntityId;
    const itemDef = state.campaign.items['contraband_black_lotus']!;
    const harborLaw = state.campaign.lawProfiles['saltwind_harbor_law']!;

    // L2 lawful merchant refuses contraband; black-market fence accepts
    const lawfulCheck = evaluateMerchantBuybackEligibility(state, miraId, itemDef, 100, playerId, itemEntityId);
    expect(lawfulCheck.allowed).toBe(false);
    expect(lawfulCheck.rejectionCode).toBe(MerchantBuybackRejectionReason.ContrabandRefused);
    const fenceCheck = evaluateMerchantBuybackEligibility(state, fenceId, itemDef, 100, playerId, itemEntityId);
    expect(fenceCheck.allowed).toBe(true);

    // L3 opposed Sleight of Hand/Bluff vs Spot/Search check: high actor roll evades inspection
    const evadedRes = inspectActorForContraband(state, playerId, inspectorId, harborLaw, {
      confiscate: false,
      allowConcealmentCheck: true,
      forcedActorRoll: 20,
      forcedGuardRoll: 1
    });
    expect(evadedRes.foundCount).toBe(0);
    expect(evadedRes.evadedBySkillCheck).toBe(true);

    // Low actor roll gets caught under active alias without staining true identity
    const disguisedState = addComponent(state, playerId, {
      type: ComponentType.IdentityMask,
      disguisedAsFactionId: 'saltwind_guild',
      disguiseCheckTotal: 22,
      suspicion: 0,
      maxSuspicion: 100,
      aliasId: 'alias_captain_reed',
      aliasDisplayName: 'Captain Reed'
    });
    const caughtAliasRes = inspectActorForContraband(disguisedState, playerId, inspectorId, harborLaw, {
      confiscate: false,
      allowConcealmentCheck: true,
      forcedActorRoll: 1,
      forcedGuardRoll: 20
    });
    expect(caughtAliasRes.foundCount).toBe(1);
    expect(caughtAliasRes.bountyRecorded).toBe(true);
    const maskedBounties = getActiveBountiesForActor(caughtAliasRes.state, playerId);
    expect(maskedBounties.length).toBe(1);
    expect(maskedBounties[0]?.aliasId).toBe('alias_captain_reed');
    expect(maskedBounties[0]?.offenderEntityId).toBeUndefined();
    const unmaskedState = removeComponent(caughtAliasRes.state, playerId, ComponentType.IdentityMask);
    expect(getActiveBountiesForActor(unmaskedState, playerId).length).toBe(0);

    // L1 bounty settlement: pay_fine & bribe paths
    const caughtTrueRes = inspectActorForContraband(state, playerId, inspectorId, harborLaw, {
      confiscate: false,
      allowConcealmentCheck: false
    });
    expect(caughtTrueRes.bountyRecorded).toBe(true);
    const funded = addEntityCurrency(caughtTrueRes.state, playerId, 50000);
    const paidRes = resolveGuardBountySettlement(funded.state, playerId, inspectorId, harborLaw.id, 'pay_fine');
    expect(paidRes.success).toBe(true);

    const bribeRes = resolveGuardBountySettlement(funded.state, playerId, inspectorId, harborLaw.id, 'bribe', {
      forcedRoll: 20
    });
    expect(bribeRes.mode).toBe('bribe');

    // Live executeDnD35eSpellCast of Invisibility targeting the contraband item
    const sys = getDnD35SystemContent(state.campaign)!;
    const invisSpell = sys.spells['invisibility']!;
    const candidates = collectActorSubTargetCandidates(state, playerId, 'item', {
      spellId: invisSpell.id,
      allowCreatureTarget: true
    });
    expect(candidates[0]?.ref.kind).toBe('entity');
    expect(candidates.some((c) => c.ref.kind === 'item' && c.ref.itemEntityId === itemEntityId)).toBe(true);

    const playerPos = getComponent(state, playerId, ComponentType.Position) as PositionComponent;
    const castItemRes = executeDnD35eSpellCast(
      state,
      playerId,
      { x: playerPos.x, y: playerPos.y, z: playerPos.z },
      {
        classId: 'sorcerer',
        spellId: 'invisibility',
        subTarget: { kind: 'item', itemEntityId }
      }
    );
    expect(castItemRes.success).toBe(true);
    const postItemCast = castItemRes.state;

    // Carrier is NOT invisible; item carries concealed:visual
    const carrierStatus = getComponent(postItemCast, playerId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    expect(
      carrierStatus?.activeEffects.some((e) => e.grantedTags?.includes(CONSOLE_CONCEALMENT_TAG.Invisible)) ?? false
    ).toBe(false);
    const itemComp = getComponent(postItemCast, itemEntityId, ComponentType.Item) as ItemComponent;
    expect(itemComp.itemOverlays?.some((o) => o.grantedTags?.includes(CONSOLE_CONCEALMENT_TAG.Visual)) ?? false).toBe(
      true
    );

    // Ordinary inspector misses visually concealed item; inspector with PropertyOverlay senses:see_invisibility pierces it
    const missedRes = inspectActorForContraband(postItemCast, playerId, inspectorId, harborLaw, {
      confiscate: false,
      allowConcealmentCheck: false
    });
    expect(missedRes.foundCount).toBe(0);
    expect(missedRes.concealedSkippedCount).toBe(1);

    const seerState = upsertPropertyOverlayLayer(postItemCast, inspectorId, {
      layerId: 'spell:see_invisibility',
      source: 'spell:see_invisibility',
      priority: 10,
      grantedTags: [CONSOLE_INSPECTION_SENSE_TAG.SeeInvisibility]
    });
    const piercedRes = inspectActorForContraband(seerState, playerId, inspectorId, harborLaw, {
      confiscate: false,
      allowConcealmentCheck: false
    });
    expect(piercedRes.foundCount).toBe(1);

    // Live executeDnD35eSpellCast of Invisibility targeting the creature itself grants invisible status
    const castCreatureRes = executeDnD35eSpellCast(
      state,
      playerId,
      { x: playerPos.x, y: playerPos.y, z: playerPos.z },
      {
        classId: 'sorcerer',
        spellId: 'invisibility',
        subTarget: { kind: 'entity' }
      }
    );
    expect(castCreatureRes.success).toBe(true);
    const selfStatus = getComponent(castCreatureRes.state, playerId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    expect(
      selfStatus?.activeEffects.some((e) => e.grantedTags?.includes(CONSOLE_CONCEALMENT_TAG.Invisible)) ?? false
    ).toBe(true);

    // Extradimensional ward + suppressedTags masks item from L2 merchants and L1 confiscation
    const wardedState = upsertPropertyOverlayLayer(postItemCast, itemEntityId, {
      layerId: 'test_bag',
      source: 'test:extradimensional',
      priority: 20,
      grantedTags: [CONSOLE_CONCEALMENT_TAG.Extradimensional],
      suppressedTags: ['contraband', 'poison', 'smuggled_spice']
    });
    expect(evaluateMerchantBuybackEligibility(wardedState, miraId, itemDef, 100, playerId, itemEntityId).allowed).toBe(
      true
    );
    expect(confiscateJurisdictionItems(wardedState, playerId, harborLaw, inspectorId).confiscatedCount).toBe(0);
  });

  test('Pillars 2, 4 & 5: Hearthvale homestead/pasture/husbandry, household & bonds, NPC ownership isolation, and victories/retirement epilogues', () => {
    initRNG(22304);
    let state = buildGameState(loadCampaignFromDisk('realms-of-shroudgarde'), 22304);
    const playerId = getPlayerEntityId(state)!;

    // Retirement condition is manualOnly and must NOT auto-trigger on Turn 1
    const turn1Eval = evaluateCampaignEndConditions(state);
    expect(turn1Eval.activeCampaignEnding).toBeUndefined();
    expect(turn1Eval.uiMode).not.toBe(UIMode.CampaignEnding);

    // An NPC-owned Rank 3 settlement must NOT satisfy player's primary settlement or victory_lord_of_hearthvale
    let npcOwnerId: EntityId;
    [state, npcOwnerId] = spawnEntity(state, 'peasant_villager', 2, 2);
    const npcFounded = foundOrBindAreaSettlement(state, {
      areaId: 'shroudgarde_courtyard',
      name: 'NPC Estate',
      ownerEntityId: npcOwnerId,
      initialRank: 3
    });
    state = npcFounded.state;
    expect(resolveActorPrimarySettlement(state, playerId)).toBeUndefined();
    expect(evaluateCampaignEndConditions(state).activeCampaignEnding).toBeUndefined();

    // Claim Hearthvale Homestead, toggle policy, create pasture, assign livestock, and run catch-up
    state = { ...state, currentAreaId: 'hearthvale_homestead' };
    const claimed = foundOrBindAreaSettlement(state, {
      areaId: 'hearthvale_homestead',
      name: 'Hearthvale Homestead',
      ownerEntityId: playerId,
      initialRank: 1
    });
    state = setSettlementRank(claimed.state, 3, 'hearthvale_homestead');
    const policyRes = toggleSettlementPolicy(state, 'delegated_farming', 'hearthvale_homestead');
    expect(policyRes.enabled).toBe(true);
    state = policyRes.state;

    state = createPastureZone(state, {
      id: 'south_meadow',
      name: 'South Meadow',
      cells: [
        { x: 5, y: 5, z: 0 },
        { x: 6, y: 5, z: 0 },
        { x: 5, y: 6, z: 0 },
        { x: 6, y: 6, z: 0 }
      ],
      carryingCapacity: 6
    });
    let cowId: EntityId;
    [state, cowId] = spawnEntity(state, 'dairy_cow', 5, 5);
    const assigned = assignLivestockToPasture(state, cowId, playerId, 'south_meadow');
    expect(assigned.assigned).toBe(true);
    state = applyPastureHusbandryCatchUp(
      { ...assigned.state, globalTurn: (assigned.state.globalTurn ?? 0) + 1000 },
      'hearthvale_homestead'
    ).state;

    // Pillar 4: Household & spouse social bond
    let spouseId: EntityId;
    [state, spouseId] = spawnEntity(state, 'peasant_villager', 4, 4);
    state = createHousehold(state, {
      id: 'hh_hearthvale',
      name: 'House Vance',
      headEntityId: playerId,
      homeAreaId: 'hearthvale_homestead',
      homeCoord: { x: 4, y: 4, z: 0 },
      memberEntityIds: [playerId, spouseId]
    });
    state = addOrUpdateSocialBond(state, playerId, spouseId, { bondKind: 'spouse', strength: 85 });

    // Primary settlement resolves to Hearthvale even when player travels elsewhere
    state = { ...state, currentAreaId: 'shroudgarde_courtyard' };
    expect(resolveActorPrimarySettlement(state, playerId)?.areaId).toBe('hearthvale_homestead');

    // Victory 1: Warden of Hearthvale + conditional epilogue fragments
    const lordVictory = evaluateCampaignEndConditions(state);
    expect(lordVictory.activeCampaignEnding?.endConditionId).toBe('victory_lord_of_hearthvale');
    const lordLegacy = buildLegacySummaryDTO(lordVictory);
    expect(lordLegacy.homesteadName).toBe('Hearthvale Homestead');
    expect(lordLegacy.epilogueFragments.some((f) => f.id === 'epilogue_lord_dynasty')).toBe(true);

    // Victory 2: Herald of Faith (deity favor >= 60 + MemoryComponent.fame >= 100)
    const adopted = adoptOrSwitchPatronDeity(state, playerId, 'pelor');
    const favored = recordDeityFavorDelta(adopted.state, playerId, 70, 'Blessed Shroudgarde');
    const baseMem =
      (getComponent(favored.state, playerId, ComponentType.Memory) as MemoryComponent | undefined) ??
      createDefaultMemoryComponent();
    let faithState: GameState = {
      ...addComponent(favored.state, playerId, { ...baseMem, fame: 120 }),
      completedEndConditionIds: ['victory_lord_of_hearthvale']
    };
    faithState = evaluateCampaignEndConditions(faithState);
    expect(faithState.activeCampaignEnding?.endConditionId).toBe('victory_herald_of_faith');

    // Victory 3: Master of Saltwind's Shadows (MemoryComponent.infamy >= 100)
    let shadowState: GameState = {
      ...addComponent(state, playerId, { ...baseMem, infamy: 120 }),
      completedEndConditionIds: ['victory_lord_of_hearthvale']
    };
    shadowState = evaluateCampaignEndConditions(shadowState);
    expect(shadowState.activeCampaignEnding?.endConditionId).toBe('victory_shadow_broker');

    // Voluntary Retirement + epilogue fragments
    const retired = triggerVoluntaryRetirement(state, 'retirement_golden_years');
    expect(retired.activeCampaignEnding?.endConditionId).toBe('retirement_golden_years');
    const retireLegacy = buildLegacySummaryDTO(retired);
    expect(retireLegacy.epilogueFragments.some((f) => f.id === 'epilogue_retire_homestead')).toBe(true);
    expect(retireLegacy.epilogueFragments.some((f) => f.id === 'epilogue_retire_kin')).toBe(true);
  });

  test('3-seed × 120-turn headless 5-pillar soak and save/load serialization round-trip', () => {
    const campaign = loadCampaignFromDisk('realms-of-shroudgarde');
    for (const seed of [22310, 22320, 22330]) {
      initRNG(seed);
      let state = buildGameState(campaign, seed);
      const playerId = getPlayerEntityId(state)!;
      state = buildAuthenticLevel4Sorcerer(state, playerId);

      for (let turn = 0; turn < 120; turn++) {
        state = tickHeadlessTurn(state, playerId);
        expect(state.activeCampaignEnding).toBeUndefined();
      }

      const serialized = serializeGameState(state);
      const json = JSON.stringify(serialized);
      const restored = deserializeGameState(JSON.parse(json), campaign);
      expect(getPlayerEntityId(restored)).toBe(playerId);
      expect(restored.currentAreaId).toBe(state.currentAreaId);
      expect(restored.globalTurn).toBe(state.globalTurn);
    }
  });
});
