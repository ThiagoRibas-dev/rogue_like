import { describe, expect, it } from 'bun:test';
import { processSelectDialogueOptionIntent } from '../../src/actions/dialogue.actions.ts';
import { evaluateCompanionGambits } from '../../src/ai/companion_targeting.ts';
import { RelationshipAxisKey } from '../../src/constants/personality.constants.ts';
import { HEARTHSTONE_HUB_DIALOGUE_ID } from '../../src/constants/settlement.constants.ts';
import { addComponent, getComponent, getPlayerEntityId } from '../../src/core/ecs/ecs_core.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { initRNG } from '../../src/core/rng.ts';
import { deserializeGameState, serializeGameState } from '../../src/core/save.ts';
import { validateCampaign } from '../../src/editor/campaign_validator.ts';
import { applyCharacterCreationToPlayer } from '../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { getValidVerbsForTarget, processApplyIntent } from '../../src/systems/apply.system.ts';
import {
  resolveActorCommandAuthorityProfile,
  resolveCommandAuthorityDomains,
  resolveGambitVocabulary,
  setCompanionGambits,
  updateControllerLink
} from '../../src/systems/companion_commands.system.ts';
import { processDeathSystem } from '../../src/systems/death.system.ts';
import { startDialogue } from '../../src/systems/dialogue.system.ts';
import { grantItemToActorInventory } from '../../src/systems/inventory.system.ts';
import { formatCropPlotKey, getValidFarmingVerbsForTile } from '../../src/systems/labor/farming.system.ts';
import { getValidHusbandryVerbsForEntity } from '../../src/systems/labor/pasture.system.ts';
import {
  assignResidentOccupation,
  assignSettlementRole,
  foundOrBindAreaSettlement,
  getSettlementAssignedRoleEntityIds,
  resolveAreaSettlement,
  resolveSettlementRoles,
  toggleSettlementPolicy
} from '../../src/systems/labor/settlement.system.ts';
import { buildHearthstoneHubDialogueTree } from '../../src/systems/labor/settlement_hubs.ts';
import { applySettlementEconomyCatchUp } from '../../src/systems/labor/settlement_economy.system.ts';
import { adjustDirectedSocialAxis } from '../../src/systems/social/social_graph.system.ts';
import { getTurnsPerDay } from '../../src/systems/world_clock.system.ts';
import type { CampaignData } from '../../src/types/campaign.types.ts';
import {
  ComponentType,
  type FighterComponent,
  type HusbandryComponent,
  type PositionComponent,
  type TagsComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function createCustomCampaignFixture(): CampaignData {
  const base = loadCampaignFromDisk('default');
  const firstNpcId = Object.keys(base.entities).find((id) => base.entities[id]?.isActor && id !== 'player')!;
  const baseNpc = base.entities[firstNpcId]!;
  const seedItemId = Object.keys(base.items)[0]!;

  return {
    ...base,
    rules: {
      ...base.rules,
      map: { ...base.rules.map, startingAreaId: 'safe_hub' }
    },
    items: {
      ...base.items,
      custom_fertilizer: {
        ...base.items[seedItemId]!,
        id: 'custom_fertilizer',
        name: 'Alchemical Compost',
        tags: ['tool:compost'],
        value: 5
      },
      custom_groom_brush: {
        ...base.items[seedItemId]!,
        id: 'custom_groom_brush',
        name: 'Silver Currycomb',
        tags: ['tool:grooming'],
        value: 8
      },
      custom_plumage: {
        id: 'custom_plumage',
        name: 'Irradiant Plume',
        type: 'misc',
        value: 12,
        weight: 0.2,
        description: 'Bright livestock plume harvested via custom husbandry verb.',
        glyph: 'p',
        fg: '#facc15',
        tags: ['material:feather']
      }
    },
    entities: {
      ...base.entities,
      custom_peacock: {
        ...baseNpc,
        id: 'custom_peacock',
        name: 'Crested Peafowl',
        tags: ['type:animal', 'species:peafowl'],
        husbandryProfile: {
          speciesTag: 'species:peafowl',
          feedTags: ['food:feed'],
          feedIntervalTurns: 200,
          forageConsumptionPerDay: 1,
          yields: [
            {
              verb: 'pluck_plumes',
              itemId: 'custom_plumage',
              intervalTurns: 100,
              baseCount: 2,
              requiresFed: false
            }
          ]
        }
      }
    },
    commandDomains: {
      arcane: {
        id: 'arcane',
        label: 'Arcane Focus',
        defaultTier: 'none',
        grantedVerbsByMinTier: {
          tactical_directive: ['order_target']
        },
        rules: [
          {
            id: 'arcane_bonded_cohort',
            domain: 'arcane',
            tier: 'tactical_directive',
            provenanceTagsAny: ['cohort'],
            minLoyalty: 40,
            reasonTemplate: 'Arcane bond unlocked through cohort loyalty.'
          }
        ]
      }
    },
    commandAuthorityRules: [
      {
        id: 'arcane_override_familiar',
        domain: 'arcane',
        tier: 'direct_control',
        provenanceTagsAny: ['familiar'],
        reasonTemplate: 'Familiars obey arcane link directly.'
      }
    ],
    gambitVocabulary: {
      conditions: {
        enemy_is_undead: {
          id: 'enemy_is_undead',
          label: 'Enemy is Undead',
          evaluatorKind: 'target_tag_match',
          targetTagsAny: ['type:undead']
        }
      },
      actions: {
        focus_undead_foe: {
          id: 'focus_undead_foe',
          label: 'Smite Undead Target',
          actionMode: 'target_tag_priority',
          targetTagsAny: ['type:undead'],
          preferNearest: true,
          fallbackNearest: true
        }
      }
    },
    farmingVerbs: {
      fertilize_soil: {
        id: 'fertilize_soil',
        label: 'Fertilize Plot',
        actionCost: 'standard',
        reachTiles: 2,
        effectHandler: 'apply_plot_delta',
        requiresTilled: true,
        requiresToolTag: 'tool:compost',
        moistureDelta: 0.15,
        strainDelta: 0.5,
        growthDelta: 0.25,
        cooldownTurns: 20,
        logMessage: 'Enriched soil with alchemical compost.'
      }
    },
    husbandryVerbs: {
      brush_coat: {
        id: 'brush_coat',
        label: 'Brush Coat',
        actionCost: 'standard',
        reachTiles: 2,
        effectHandler: 'care_action',
        speciesTags: ['species:peafowl'],
        requiredToolTag: 'tool:grooming',
        qualityDelta: 0.5,
        cooldownTurns: 25,
        logMessage: 'Brushed plumage to a lustrous sheen.'
      }
    },
    settlementRoles: {
      blacksmith: {
        id: 'blacksmith',
        label: 'Master Smith',
        description: 'Forges civic equipment and brings trade revenue to the settlement.',
        authorityRequirement: 'schedule_and_policy',
        dialogueOptionLabel: 'Master Smith',
        dialogueSummaryLabel: 'Master Smith(s)',
        dailyBaseRevenueUnits: 300,
        commerceWeight: 1,
        shopkeeperBehavior: false,
        innkeeperBehavior: false
      }
    },
    policies: {
      ...base.policies,
      chartered_guild_economy: {
        id: 'chartered_guild_economy',
        name: 'Chartered Guild Rates',
        description: 'Overrides tax cycle, tax rate, and shop markup via declarative economy policy.',
        minSettlementRank: 1,
        fertilityCapBonus: 0,
        cropGrowthMultiplier: 1,
        weedGrowthMultiplier: 1,
        livestockYieldMultiplier: 1,
        workRateBonus: 0,
        tourismAppealBonus: 0.5,
        taxRateMultiplier: 1,
        upkeepBaseUnitsPerDay: 10,
        delegateFarming: false,
        openForBusiness: true,
        autoShipping: false,
        autoTaxPayment: true,
        ignoreSeasonPenalty: false,
        economy: {
          taxRateBaseUnitsPerRank: 120,
          taxCycleDays: 5,
          taxDelinquencyCycleThreshold: 1,
          taxDelinquencyStandingPenalty: -15,
          shopStockRetailMarkup: 1.5,
          shopStockDailySalesPerKeeper: 4,
          shopkeeperBaseDailyRevenueUnits: 250,
          innkeeperBaseBedRevenueUnits: 140,
          commerceSkillRequirements: [{ skillId: 'diplomacy', weight: 1, bonusPerPoint: 0.1 }]
        }
      }
    }
  };
}

function buildInitializedState(campaign: CampaignData, seed = 21901): { readonly state: GameState; readonly playerId: EntityId } {
  initRNG(seed);
  let state = buildGameState(campaign, seed);
  for (const placed of campaign.areas['safe_hub']?.placedEntities ?? []) {
    state = spawnEntity(state, placed.templateId, placed.x, placed.y)[0];
  }
  state = applyCharacterCreationToPlayer(state, {
    raceId: 'human',
    classId: 'fighter',
    abilityAssignments: { str: 16, dex: 12, con: 14, int: 12, wis: 10, cha: 14 },
    alignment: 'LG'
  });
  const playerId = getPlayerEntityId(state)!;
  return { state, playerId };
}

describe('Milestone 219 Track B: Open Vocabularies & Authorable Settlement Economy', () => {
  it('1. Custom Command Authority Domains & Gambit Vocabulary evaluate live without hardcoded branches', () => {
    const campaign = createCustomCampaignFixture();
    let { state, playerId } = buildInitializedState(campaign, 21902);
    const npcTpl = Object.keys(campaign.entities).find((id) => campaign.entities[id]?.isActor && id !== 'player')!;

    const domains = resolveCommandAuthorityDomains(state);
    expect(domains['arcane']?.label).toBe('Arcane Focus');

    let cohortId: EntityId;
    [state, cohortId] = spawnEntity(state, npcTpl, 6, 5);
    state = addComponent(state, cohortId, { type: ComponentType.Faction, factionId: 'player' });
    state = updateControllerLink(state, cohortId, {
      controllerEntityId: playerId,
      tags: ['cohort'],
      role: 'cohort'
    });
    state = adjustDirectedSocialAxis(state, cohortId, playerId, RelationshipAxisKey.Loyalty, 60);

    const auth = resolveActorCommandAuthorityProfile(state, playerId, cohortId);
    expect(auth.domains['arcane']).toBe('tactical_directive');
    expect(auth.allowedVerbs).toContain('order_target');

    // Familiar rule from commandAuthorityRules overrides to direct_control
    let familiarId: EntityId;
    [state, familiarId] = spawnEntity(state, npcTpl, 6, 6);
    state = addComponent(state, familiarId, { type: ComponentType.Faction, factionId: 'player' });
    state = updateControllerLink(state, familiarId, {
      controllerEntityId: playerId,
      tags: ['familiar'],
      role: 'familiar'
    });
    expect(resolveActorCommandAuthorityProfile(state, playerId, familiarId).domains['arcane']).toBe('direct_control');

    // Unknown gambit action is cleanly rejected by setCompanionGambits
    const rejected = setCompanionGambits(state, playerId, cohortId, [
      { id: 'bad_rule', enabled: true, when: 'always', then: 'nonexistent_gambit_action' }
    ]);
    expect(rejected.success).toBe(false);

    // Custom gambit vocabulary resolves and executes against undead target over human bandit target
    const vocab = resolveGambitVocabulary(state);
    expect(vocab.conditions['enemy_is_undead']).toBeDefined();
    expect(vocab.actions['focus_undead_foe']).toBeDefined();

    const accepted = setCompanionGambits(state, playerId, cohortId, [
      { id: 'smite_undead', enabled: true, when: 'enemy_is_undead', then: 'focus_undead_foe' }
    ]);
    expect(accepted.success).toBe(true);
    state = accepted.state;

    let closerHumanId: EntityId;
    [state, closerHumanId] = spawnEntity(state, npcTpl, 7, 5);
    state = addComponent(state, closerHumanId, {
      type: ComponentType.Faction,
      factionId: 'monster'
    });

    let fartherUndeadId: EntityId;
    [state, fartherUndeadId] = spawnEntity(state, npcTpl, 8, 5);
    state = addComponent(state, fartherUndeadId, {
      type: ComponentType.Faction,
      factionId: 'monster'
    });
    const existingTags = (getComponent(state, fartherUndeadId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
    state = addComponent(state, fartherUndeadId, {
      type: ComponentType.Tags,
      tags: [...existingTags, 'type:undead']
    });

    const directive = evaluateCompanionGambits(state, cohortId, 10);
    expect(directive).not.toBeNull();
    expect(directive?.matchedRule.id).toBe('smite_undead');
    expect(directive?.preferredTarget?.targetId).toBe(fartherUndeadId);
  });

  it('2. Custom Farming & Husbandry Verbs project to Apply Menu, honor reach & cooldowns, and mutate plot/livestock', () => {
    const campaign = createCustomCampaignFixture();
    let { state, playerId } = buildInitializedState(campaign, 21903);
    const pPos = getComponent(state, playerId, ComponentType.Position) as PositionComponent;

    // Grant farming tool, compost, and grooming brush
    const hoeId = Object.keys(campaign.items).find((id) => campaign.items[id]?.tags?.includes('tool:farming'));
    expect(hoeId).toBeDefined();
    state = grantItemToActorInventory(state, playerId, hoeId!).state;
    state = grantItemToActorInventory(state, playerId, 'custom_fertilizer').state;
    state = grantItemToActorInventory(state, playerId, 'custom_groom_brush').state;

    // Till a tile 2 steps away, then move back to original position so target is at reach 2
    const farCoord = { x: pPos.x + 2, y: pPos.y, z: pPos.z ?? 0 };
    state = addComponent(state, playerId, { ...pPos, x: farCoord.x - 1 });
    const tillRes = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'till',
      target: { type: 'tile', ...farCoord }
    });
    expect(tillRes.success).toBe(true);
    state = tillRes.state;
    state = addComponent(state, playerId, { ...pPos });

    const validAtRange2 = getValidFarmingVerbsForTile(state, playerId, farCoord);
    expect(validAtRange2).toContain('fertilize_soil');

    const menuVerbsAtRange2 = getValidVerbsForTarget(state, playerId, { type: 'tile', ...farCoord });
    expect(menuVerbsAtRange2).toContain('fertilize_soil');

    const fertRes = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'fertilize_soil',
      target: { type: 'tile', ...farCoord }
    });
    expect(fertRes.success).toBe(true);
    state = fertRes.state;

    const plot = state.colonyState?.cropPlots[formatCropPlotKey(state.currentAreaId, farCoord.x, farCoord.y, farCoord.z)];
    expect(plot?.strainQuality).toBeGreaterThan(1.0);
    expect(plot?.verbWatermarks?.['fertilize_soil']).toBe(state.globalTurn ?? 0);

    // Cooldown prevents immediate re-fertilize
    const repeatFert = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'fertilize_soil',
      target: { type: 'tile', ...farCoord }
    });
    expect(repeatFert.success).toBe(false);

    // Custom Livestock + Husbandry Verb ('brush_coat' care_action + 'pluck_plumes' yield verb) at reach 2
    let birdId: EntityId;
    [state, birdId] = spawnEntity(state, 'custom_peacock', pPos.x, pPos.y + 2);
    const husbandry: HusbandryComponent = {
      type: ComponentType.Husbandry,
      speciesTag: 'species:peafowl',
      quality: 1.0,
      isFed: true,
      lastFedTurn: state.globalTurn ?? 0,
      lastYieldTurnByVerb: {},
      readyYieldByVerb: { pluck_plumes: true },
      lastUpdatedTurn: state.globalTurn ?? 0
    };
    state = addComponent(state, birdId, husbandry);

    const validHusbandry = getValidHusbandryVerbsForEntity(state, playerId, birdId);
    expect(validHusbandry).toContain('brush_coat');
    expect(validHusbandry).toContain('pluck_plumes');

    // At distance 2, reach-2 care verb 'brush_coat' is in menu, while reach-1 yield verb 'pluck_plumes' is out of reach
    const menuAtDist2 = getValidVerbsForTarget(state, playerId, { type: 'entity', entityId: birdId });
    expect(menuAtDist2).toContain('brush_coat');
    expect(menuAtDist2).not.toContain('pluck_plumes');

    const brushRes = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'brush_coat',
      target: { type: 'entity', entityId: birdId }
    });
    expect(brushRes.success).toBe(true);
    state = brushRes.state;
    expect((getComponent(state, birdId, ComponentType.Husbandry) as HusbandryComponent).quality).toBe(1.5);

    // Move adjacent (distance 1) so reach-1 'pluck_plumes' enters the Apply menu
    state = addComponent(state, playerId, { ...pPos, y: pPos.y + 1 });
    const entityMenuVerbs = getValidVerbsForTarget(state, playerId, { type: 'entity', entityId: birdId });
    expect(entityMenuVerbs).toContain('pluck_plumes');

    const preItems = Object.keys(state.entities).length;
    const pluckRes = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'pluck_plumes',
      target: { type: 'entity', entityId: birdId }
    });
    expect(pluckRes.success).toBe(true);
    state = pluckRes.state;
    expect(Object.keys(state.entities).length).toBeGreaterThan(preItems);
  });

  it('3. Custom Settlement Roles & Economy Policy Overrides drive Hearthstone Hub, Death Pruning, Save Round-Trip & Catch-Up', () => {
    const campaign = createCustomCampaignFixture();
    let { state, playerId } = buildInitializedState(campaign, 21904);
    const npcTpl = Object.keys(campaign.entities).find((id) => campaign.entities[id]?.isActor && id !== 'player')!;

    const roles = resolveSettlementRoles(state);
    expect(roles['blacksmith']?.dailyBaseRevenueUnits).toBe(300);

    state = foundOrBindAreaSettlement(state, { name: 'Guildford Forge' }).state;
    state = toggleSettlementPolicy(state, 'chartered_guild_economy').state;

    let smithId: EntityId;
    [state, smithId] = spawnEntity(state, npcTpl, 6, 5);
    state = addComponent(state, smithId, { type: ComponentType.Faction, factionId: 'player' });
    state = updateControllerLink(state, smithId, {
      controllerEntityId: playerId,
      role: 'resident',
      tags: ['resident']
    });
    state = addComponent(state, smithId, {
      type: ComponentType.Tags,
      tags: ['role:resident']
    });
    state = adjustDirectedSocialAxis(state, smithId, playerId, RelationshipAxisKey.Loyalty, 50);

    // Hearthstone Hub exposes custom Master Smith role dynamically
    const hubTree = buildHearthstoneHubDialogueTree(state, playerId);
    const roleNode = hubTree.nodes['hearthstone_roles'];
    const assignOpt = roleNode?.options.find((o) => o.id === `hearthstone_role_blacksmith_${smithId}`);
    expect(assignOpt).toBeDefined();
    expect(assignOpt?.text).toContain('[Assign Master Smith]');

    // Assign via Hearthstone dialogue option pipeline
    state = startDialogue(state, playerId, HEARTHSTONE_HUB_DIALOGUE_ID).state;
    state = {
      ...state,
      activeDialogue: { ...state.activeDialogue!, currentNodeId: 'hearthstone_roles' }
    };
    state = processSelectDialogueOptionIntent(state, {
      type: IntentType.SelectDialogueOption,
      entityId: playerId,
      optionId: assignOpt!.id
    }).state;

    let settlement = resolveAreaSettlement(state);
    expect(getSettlementAssignedRoleEntityIds(settlement, 'blacksmith')).toContain(smithId);

    // Save/Load round-trip preserves assignedRoles
    const reloaded = deserializeGameState(serializeGameState(state), campaign);
    expect(getSettlementAssignedRoleEntityIds(resolveAreaSettlement(reloaded), 'blacksmith')).toContain(smithId);

    // Also test Shopkeeper override & tax cycle override from chartered_guild_economy
    let keeperId: EntityId;
    [state, keeperId] = spawnEntity(reloaded, npcTpl, 7, 5);
    state = addComponent(state, keeperId, { type: ComponentType.Faction, factionId: 'player' });
    state = updateControllerLink(state, keeperId, {
      controllerEntityId: playerId,
      role: 'resident',
      tags: ['resident']
    });
    state = adjustDirectedSocialAxis(state, keeperId, playerId, RelationshipAxisKey.Loyalty, 50);
    state = assignResidentOccupation(state, playerId, keeperId, Object.keys(campaign.occupations)[0] ?? undefined).state;
    state = assignSettlementRole(state, 'shopkeeper', keeperId, true);

    // Advance 5 days (overridden taxCycleDays = 5 instead of default 7)
    const turnsPerDay = getTurnsPerDay(state);
    state = {
      ...state,
      globalTurn: (state.globalTurn ?? 0) + turnsPerDay * 5
    };
    const ecoRes = applySettlementEconomyCatchUp(state);
    state = ecoRes.state;
    expect(ecoRes.customRoleRevenueUnits).toBeGreaterThan(0);
    expect(ecoRes.shopRevenueUnits).toBeGreaterThan(0);
    settlement = resolveAreaSettlement(state);
    if (settlement?.taxJurisdictionId) {
      expect(ecoRes.taxPaidUnits).toBe(120 * settlement.rank);
    }

    // Save/load round-trip preserves custom settlement.assignedRoles and keeps smithId referenced
    const reloadedAfterRole = deserializeGameState(serializeGameState(state), campaign);
    expect(getSettlementAssignedRoleEntityIds(resolveAreaSettlement(reloadedAfterRole), 'blacksmith')).toContain(
      smithId
    );
    expect(reloadedAfterRole.nextEntityId).toBeGreaterThan(smithId);

    // Death system prunes custom role assignment cleanly
    const smithFighter = getComponent(state, smithId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, smithId, { ...smithFighter, hp: -20 });
    state = addComponent(state, smithId, { type: ComponentType.Death, causeOfDeath: 'slain' });
    state = processDeathSystem(state);
    expect(getSettlementAssignedRoleEntityIds(resolveAreaSettlement(state), 'blacksmith')).not.toContain(smithId);
  });

  it('4. Campaign Validator accepts valid custom vocabularies and flags broken effectHandlers, items, domains & roles', async () => {
    const validCampaign = createCustomCampaignFixture();
    const validReport = await validateCampaign(validCampaign);
    const openVocabErrors = validReport.errors.filter(
      (e) =>
        e.path.startsWith('farmingVerbs') ||
        e.path.startsWith('husbandryVerbs') ||
        e.path.startsWith('commandAuthorityRules') ||
        e.path.includes('assign_settlement_role')
    );
    expect(openVocabErrors).toHaveLength(0);

    const brokenCampaign: CampaignData = {
      ...validCampaign,
      farmingVerbs: {
        ...validCampaign.farmingVerbs,
        bad_farm: {
          ...validCampaign.farmingVerbs['fertilize_soil']!,
          id: 'bad_farm',
          effectHandler: 'unknown_handler' as unknown as 'till'
        }
      },
      husbandryVerbs: {
        ...validCampaign.husbandryVerbs,
        bad_pluck: {
          id: 'bad_pluck',
          label: 'Bad Pluck',
          actionCost: 'standard',
          reachTiles: 1,
          effectHandler: 'harvest_yield',
          yieldItemId: 'nonexistent_item_id'
        }
      },
      commandAuthorityRules: [
        {
          id: 'bad_domain_rule',
          domain: 'nonexistent_domain',
          tier: 'direct_control'
        }
      ],
      triggers: {
        ...validCampaign.triggers,
        bad_role_trig: {
          id: 'bad_role_trig',
          eventType: 'on_turn_start',
          conditions: [],
          consequences: [
            {
              type: 'assign_settlement_role',
              role: 'nonexistent_role',
              actorEntityId: 1,
              assign: true
            }
          ]
        }
      }
    };

    const brokenReport = await validateCampaign(brokenCampaign);
    expect(brokenReport.errors.some((e) => e.path === 'farmingVerbs.bad_farm.effectHandler')).toBe(true);
    expect(brokenReport.errors.some((e) => e.path === 'husbandryVerbs.bad_pluck.yieldItemId')).toBe(true);
    expect(brokenReport.errors.some((e) => e.path === 'commandAuthorityRules[0].domain')).toBe(true);
    expect(brokenReport.errors.some((e) => e.path === 'triggers.bad_role_trig.consequences[0].role')).toBe(true);
  });
});
