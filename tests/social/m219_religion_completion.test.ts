import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent, getPlayerEntityId } from '../../src/core/ecs/ecs_core.ts';
import { loadCampaign } from '../../src/core/loader.ts';
import { validateCampaign } from '../../src/editor/campaign_validator.ts';
import {
  applyCharacterCreationToPlayer,
  type CharacterCreationDraft
} from '../../src/rulesets/dnd35e/character_builder.ts';
import { PROCEDURAL_HUB_DIALOGUE_ID } from '../../src/constants/social.constants.ts';
import { processApplyIntent } from '../../src/systems/apply.system.ts';
import { getEntityCurrencyBalance } from '../../src/systems/currency.system.ts';
import { isInvariantTrackActive } from '../../src/systems/invariant_track.system.ts';
import { resolveDialogueTree } from '../../src/systems/dialogue.system.ts';
import {
  evaluateDeedAgainstActorReligion,
  migrateLegacyDeityTenetsToRegistry,
  performClergyAtonementRite,
  resolveCanonicalDeityTenets,
  upsertActorReligion
} from '../../src/systems/religion.system.ts';
import { evaluateWitnessedDeed } from '../../src/systems/reputation.system.ts';
import { executeConsequenceAction } from '../../src/systems/trigger/consequence_executor.ts';
import type { CampaignData } from '../../src/types/campaign.types.ts';
import type { DeityDefinition } from '../../src/types/campaign/social.ts';
import {
  ComponentType,
  type FighterComponent,
  type InventoryComponent,
  type ItemComponent,
  type QuestLogComponent,
  type ReligionComponent,
  type TagsComponent
} from '../../src/types/components.types.ts';
import { GameEventType } from '../../src/types/events.types.ts';
import type { EntityId, GameState, Tile } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import type { ConsequenceAction } from '../../src/types/trigger.types.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildOpenRoom(state: GameState, width = 12, height = 12): GameState {
  const tiles: Tile[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const border = x === 0 || y === 0 || x === width - 1 || y === height - 1;
      tiles.push({
        type: border ? 'stone_wall' : 'stone_floor',
        tileId: border ? 'stone_wall' : 'stone_floor',
        explored: true
      });
    }
  }
  const { zSlices: _z, chunkGrid: _c, ...restMap } = state.map;
  return {
    ...state,
    map: {
      ...restMap,
      width,
      height,
      tiles
    }
  };
}

function buildDnD35eClericState(campaign: CampaignData, deityId = 'pelor', seed = 21910): {
  readonly state: GameState;
  readonly playerId: EntityId;
} {
  let state = buildOpenRoom(buildGameState(campaign, seed));
  const playerId = getPlayerEntityId(state)!;
  state = addComponent(state, playerId, {
    type: ComponentType.Position,
    x: 5,
    y: 5,
    z: 0
  });
  const draft: CharacterCreationDraft = {
    characterName: 'Brother Caelum',
    raceId: 'human',
    classId: 'cleric',
    alignment: 'NG',
    deityId,
    abilityMethod: 'point_buy',
    pointBuyBudget: 32,
    baseAbilityScores: { str: 12, dex: 12, con: 14, int: 12, wis: 16, cha: 14 },
    selectedAcfs: [],
    domains: ['sun', 'healing'],
    prohibitedSchools: [],
    skillRanks: { concentration: 4, diplomacy: 4, heal: 4, knowledge_religion: 4 },
    selectedFeats: ['extra_turning', 'combat_casting'],
    knownSpells: [],
    equipmentPackageId: 'custom',
    equipmentMode: 'custom',
    customEquipmentItems: []
  };
  state = applyCharacterCreationToPlayer(state, playerId, draft);
  return { state, playerId };
}

function spawnAltar(state: GameState, deityId: string, x: number, y: number): {
  readonly state: GameState;
  readonly altarId: EntityId;
} {
  let [s1, altarId] = createEntity(state);
  s1 = addComponent(s1, altarId, { type: ComponentType.Position, x, y, z: 0 });
  s1 = addComponent(s1, altarId, { type: ComponentType.Tags, tags: ['altar', `deity:${deityId}`] });
  s1 = addComponent(s1, altarId, {
    type: ComponentType.Identity,
    name: `Altar of ${deityId}`,
    description: 'A consecrated stone altar.',
    mannerisms: []
  });
  s1 = addComponent(s1, altarId, {
    type: ComponentType.Interactable,
    intents: [],
    verbs: ['pray', 'offer'],
    defaultVerb: 'pray',
    effectId: 'altar_worship',
    tags: ['altar', `deity:${deityId}`],
    used: false
  });
  return { state: s1, altarId };
}

async function withMockedDiskCampaignFetch<T>(
  campaignId: string,
  campaign: CampaignData,
  fn: () => Promise<T>
): Promise<T> {
  const prevFetch = globalThis.fetch;
  const fileMap: Record<string, unknown> = {
    'manifest.json': campaign.manifest,
    'rules.json': campaign.rules,
    'theme.json': campaign.theme,
    'advancement.json': campaign.advancement,
    'items.json': campaign.items,
    'effects.json': campaign.effects,
    'entities.json': campaign.entities,
    'status.json': campaign.status,
    'tiles.json': campaign.tiles,
    'factions.json': campaign.factions,
    'ai.json': campaign.ai,
    'areas.json': campaign.areas,
    'dialogues.json': campaign.dialogues,
    'quests.json': campaign.quests,
    'quest_templates.json': campaign.questTemplates,
    'villains.json': campaign.villains,
    'schemes.json': campaign.schemeRecipes,
    'phase_blocks.json': campaign.phaseBlocks,
    'agreements.json': campaign.agreements,
    'triggers.json': campaign.triggers,
    'tag_registry.json': campaign.tagRegistry,
    'reactions.json': campaign.reactions,
    'fields.json': campaign.fields,
    'spawn_pools.json': campaign.spawnPools,
    'encounter_profiles.json': campaign.encounterProfiles,
    'trait_registry.json': campaign.traitRegistry,
    'identity_generation.json': campaign.identityGeneration,
    'deities.json': campaign.deities ?? {}
  };
  globalThis.fetch = (async (input: RequestInfo | URL): Promise<Response> => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const prefix = `campaigns/${campaignId}/`;
    const idx = urlStr.indexOf(prefix);
    if (idx >= 0) {
      const filename = urlStr.slice(idx + prefix.length);
      if (Object.prototype.hasOwnProperty.call(fileMap, filename)) {
        return new Response(JSON.stringify(fileMap[filename]), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        });
      }
      return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
    }
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  try {
    return await fn();
  } finally {
    globalThis.fetch = prevFetch;
  }
}

describe('Milestone 219 — Track C1: Religion Clergy Rites, Consequence Coverage & Tenet Unification', () => {
  test('Clergy eligibility rejects non-clergy same-deity actors and respects declarative campaign rules across direct call, dialogue, and trigger consequence', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    let { state, playerId } = buildDnD35eClericState(campaign, 'pelor', 21911);

    // Put player in penance/anathema so atonement counsel and atonement effects apply
    state = addComponent(state, playerId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'pelor',
      favorScore: -30,
      taboosViolated: ['undead_pact'],
      penanceDebt: 25
    });

    // Spawn a lay worshipper of the exact same deity ('pelor'), without clergy role/occupation
    let [sLay, layWorshipperId] = createEntity(state);
    sLay = addComponent(sLay, layWorshipperId, { type: ComponentType.Position, x: 5, y: 6, z: 0 });
    sLay = addComponent(sLay, layWorshipperId, {
      type: ComponentType.Identity,
      name: 'Lay Farmer Bram',
      mannerisms: []
    });
    sLay = addComponent(sLay, layWorshipperId, { type: ComponentType.Tags, tags: ['farmer', 'human'] });
    sLay = upsertActorReligion(sLay, layWorshipperId, 'pelor');

    // 1a. Direct call rejects same-deity non-clergy actor
    const directLayRes = performClergyAtonementRite(sLay, layWorshipperId, playerId);
    expect(directLayRes.success).toBe(false);
    expect((getComponent(directLayRes.state, playerId, ComponentType.Religion) as ReligionComponent).penanceDebt).toBe(25);

    // 1b. Dialogue tree with same-deity non-clergy actor must NOT offer atonement counsel
    const layTree = resolveDialogueTree(sLay, PROCEDURAL_HUB_DIALOGUE_ID, layWorshipperId);
    expect(layTree?.nodes['__hub_atonement_counsel__']).toBeUndefined();

    // 1c. Trigger consequence perform_atonement also rejects non-clergy actor
    const trigLayState = executeConsequenceAction(
      sLay,
      { type: GameEventType.DialogueEnded, entityId: layWorshipperId } as never,
      { type: 'perform_atonement', _playerEntityId: playerId, _npcEntityId: layWorshipperId } as ConsequenceAction
    );
    expect((getComponent(trigLayState, playerId, ComponentType.Religion) as ReligionComponent).penanceDebt).toBe(25);

    // 2. Author campaign-specific clergy eligibility OUTSIDE hardcoded sets without editing TS
    const customCampaign = loadCampaignFromDisk('dnd35e-crypt', { deepClone: true });
    customCampaign.rules = {
      ...customCampaign.rules,
      religion: {
        ...(customCampaign.rules.religion ?? {}),
        clergyEligibility: {
          requiredRoleTags: ['ember_hierophant'],
          requiredOccupationIds: ['sacred_brazier_tender'],
          requiredEntityTags: ['consecrated_ember'],
          minPatronFavor: 15
        }
      }
    };

    let customState = { ...sLay, campaign: customCampaign };
    let [sCustom, customClericId] = createEntity(customState);
    sCustom = addComponent(sCustom, customClericId, { type: ComponentType.Position, x: 6, y: 5, z: 0 });
    sCustom = addComponent(sCustom, customClericId, {
      type: ComponentType.Identity,
      name: 'Ember Tender Solon',
      mannerisms: []
    });
    sCustom = addComponent(sCustom, customClericId, {
      type: ComponentType.Tags,
      tags: ['consecrated_ember']
    });
    sCustom = addComponent(sCustom, customClericId, {
      type: ComponentType.LaborProfile,
      occupationId: 'sacred_brazier_tender',
      skillWeights: {},
      preferredWorkTags: [],
      dislikedWorkTags: []
    });
    sCustom = addComponent(sCustom, customClericId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'pelor',
      favorScore: 20,
      taboosViolated: [],
      penanceDebt: 0
    });

    // Qualified across dialogue, direct call, and trigger consequence
    const customTree = resolveDialogueTree(sCustom, PROCEDURAL_HUB_DIALOGUE_ID, customClericId);
    expect(customTree?.nodes['__hub_atonement_counsel__']).toBeDefined();

    const directCustomRes = performClergyAtonementRite(sCustom, customClericId, playerId);
    expect(directCustomRes.success).toBe(true);
    expect((getComponent(directCustomRes.state, playerId, ComponentType.Religion) as ReligionComponent).penanceDebt).toBe(0);

    const trigCustomState = executeConsequenceAction(
      sCustom,
      { type: GameEventType.DialogueEnded, entityId: customClericId } as never,
      { type: 'perform_atonement', _playerEntityId: playerId, _npcEntityId: customClericId } as ConsequenceAction
    );
    expect((getComponent(trigCustomState, playerId, ComponentType.Religion) as ReligionComponent).penanceDebt).toBe(0);

    // Rival non-allied clergy matching custom occupation/tags is STILL rejected across all 3 paths
    const rivalClericState = addComponent(sCustom, customClericId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'nerull',
      favorScore: 40,
      taboosViolated: [],
      penanceDebt: 0
    });
    expect(resolveDialogueTree(rivalClericState, PROCEDURAL_HUB_DIALOGUE_ID, customClericId)?.nodes['__hub_atonement_counsel__']).toBeUndefined();
    expect(performClergyAtonementRite(rivalClericState, customClericId, playerId).success).toBe(false);
    const trigRivalState = executeConsequenceAction(
      rivalClericState,
      { type: GameEventType.DialogueEnded, entityId: customClericId } as never,
      { type: 'perform_atonement', _playerEntityId: playerId, _npcEntityId: customClericId } as ConsequenceAction
    );
    expect((getComponent(trigRivalState, playerId, ComponentType.Religion) as ReligionComponent).penanceDebt).toBe(25);
  });

  test('Religious prayer consequences execute full ConsequenceAction vocabulary, enforce nonlethalRebuke vs lethal pipeline, and reject unsupported declarations', async () => {
    const campaign = loadCampaignFromDisk('default', { deepClone: true });
    const itemId = Object.keys(campaign.items)[0]!;
    const questId = Object.keys(campaign.quests)[0]!;

    const solarisDeity: DeityDefinition = {
      id: 'solaris_test',
      name: 'Solaris',
      patronKind: 'deity',
      domains: ['sun'],
      tagAffinities: {},
      tabooTags: [],
      acceptUnmatchedOfferings: true,
      offeringValueWeight: 1,
      deedReactionRules: [],
      favorTierBoons: {},
      whisperSnippets: [],
      prayerInterventions: {
        cooldownTurns: 0,
        nonlethalRebuke: true,
        favoredAid: [
          { type: 'give_item', itemId, quantity: 1, targetId: 'player' },
          { type: 'modify_currency', amount: 25, targetId: 'player' },
          { type: 'modify_tags', add: ['blessed_by_solaris'], targetId: 'player' },
          { type: 'grant_quest', questId, targetId: 'player' }
        ],
        anathemaRebuke: [{ type: 'damage', amount: 50, damageType: 'radiant', targetId: 'player' }]
      }
    };
    const executionerDeity: DeityDefinition = {
      ...solarisDeity,
      id: 'executioner_test',
      name: 'Malakor',
      prayerInterventions: {
        cooldownTurns: 0,
        nonlethalRebuke: false,
        anathemaRebuke: [{ type: 'damage', amount: 50, damageType: 'necrotic', targetId: 'player' }]
      }
    };

    campaign.deities = {
      ...campaign.deities,
      solaris_test: solarisDeity,
      executioner_test: executionerDeity
    };

    let state = buildOpenRoom(buildGameState(campaign, 21920));
    const playerId = getPlayerEntityId(state)!;
    state = addComponent(state, playerId, { type: ComponentType.Position, x: 5, y: 5, z: 0 });
    const fighter = getComponent(state, playerId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, playerId, { ...fighter, hp: 10, maxHp: 10 });
    state = addComponent(state, playerId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'solaris_test',
      favorScore: 60,
      taboosViolated: [],
      penanceDebt: 0
    });

    const altarSpawn = spawnAltar(state, 'solaris_test', 5, 6);
    state = altarSpawn.state;
    const altarId = altarSpawn.altarId;

    const initialCoins = getEntityCurrencyBalance(state, playerId);
    const initialInvCount = (getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent | undefined)?.items.length ?? 0;

    // Pray via live processApplyIntent -> full ConsequenceAction coverage resolves cleanly once
    const prayAidRes = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'pray',
      target: { type: 'entity', entityId: altarId }
    });
    expect(prayAidRes.success).toBe(true);
    const afterAid = prayAidRes.state;
    const postInv = getComponent(afterAid, playerId, ComponentType.Inventory) as InventoryComponent;
    expect(postInv.items.length).toBe(initialInvCount + 1);
    expect((getComponent(afterAid, postInv.items[postInv.items.length - 1]!, ComponentType.Item) as ItemComponent).itemId).toBe(itemId);
    expect(getEntityCurrencyBalance(afterAid, playerId)).toBe(initialCoins + 25);
    expect((getComponent(afterAid, playerId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? []).toContain('blessed_by_solaris');
    const qLog = getComponent(afterAid, playerId, ComponentType.QuestLog) as QuestLogComponent | undefined;
    expect(qLog?.quests[questId]?.status).toBe('active');

    // Nonlethal rebuke leaves 10 HP victim alive at 1 HP (no DeathComponent)
    const nonlethalVictim = addComponent(state, playerId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'solaris_test',
      favorScore: -60,
      taboosViolated: ['blasphemy'],
      penanceDebt: 0
    });
    const prayRebukeRes = processApplyIntent(nonlethalVictim, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'pray',
      target: { type: 'entity', entityId: altarId }
    });
    const fighterAfterNonlethal = getComponent(prayRebukeRes.state, playerId, ComponentType.Fighter) as FighterComponent;
    expect(fighterAfterNonlethal.hp).toBe(1);
    expect(getComponent(prayRebukeRes.state, playerId, ComponentType.Death)).toBeUndefined();

    // Explicitly lethal rebuke invokes canonical damage pipeline (kills 10 HP victim)
    const lethalAltarSpawn = spawnAltar(state, 'executioner_test', 6, 5);
    let lethalVictim = addComponent(lethalAltarSpawn.state, playerId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'executioner_test',
      favorScore: -60,
      taboosViolated: ['blasphemy'],
      penanceDebt: 0
    });
    const prayLethalRes = processApplyIntent(lethalVictim, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'pray',
      target: { type: 'entity', entityId: lethalAltarSpawn.altarId }
    });
    expect(getComponent(prayLethalRes.state, playerId, ComponentType.Death)).toBeDefined();

    // Validation & loader reject unsupported religious consequences instead of accepting a silent no-op
    const invalidCampaign = loadCampaignFromDisk('default', { deepClone: true });
    invalidCampaign.manifest = { ...invalidCampaign.manifest, id: 'm219-invalid-rel-cons' };
    invalidCampaign.deities = {
      ...invalidCampaign.deities,
      broken_deity: {
        ...solarisDeity,
        id: 'broken_deity',
        prayerInterventions: {
          cooldownTurns: 0,
          favoredAid: [{ type: 'not_a_real_consequence_action', targetId: 'player' } as unknown as ConsequenceAction]
        }
      }
    };
    const validatorReport = await validateCampaign(invalidCampaign);
    expect(validatorReport.errors.some((e) => e.path.includes('broken_deity'))).toBe(true);
    await expect(
      withMockedDiskCampaignFetch('m219-invalid-rel-cons', invalidCampaign, () => loadCampaign('m219-invalid-rel-cons'))
    ).rejects.toThrow(/Failed to validate campaign m219-invalid-rel-cons/);
  });

  test('Legacy rules.religion.deityTenets migrates cleanly with identical deed outcomes and rejects duplicate deity declarations', async () => {
    const legacyCampaign = loadCampaignFromDisk('dnd35e-crypt', { deepClone: true });
    delete (legacyCampaign.deities as Record<string, DeityDefinition>)['storm_lord'];
    legacyCampaign.rules = {
      ...legacyCampaign.rules,
      religion: {
        defaultTabooDeedTags: ['grave_desecration'],
        defaultVirtueDeedTags: ['almsgiving'],
        deityTenets: {
          storm_lord: {
            tabooDeedTags: ['cowering'],
            virtueDeedTags: ['storm_offering'],
            penancePerTaboo: 18,
            favorPerVirtue: 14
          }
        }
      }
    };

    const runDeedScenario = (camp: CampaignData): {
      readonly source: string | undefined;
      readonly favorAfterVirtue: number;
      readonly favorAfterTaboo: number;
      readonly penanceAfterTaboo: number;
      readonly taboosViolated: ReadonlyArray<string>;
      readonly trackActive: boolean;
    } => {
      const built = buildDnD35eClericState(camp, 'storm_lord', 21930);
      let s = built.state;
      const actorId = built.playerId;

      const resolvedSource = resolveCanonicalDeityTenets(s, 'storm_lord')?.source;
      s = evaluateWitnessedDeed(s, {
        actorId,
        deedTags: ['storm_offering'],
        severity: 20,
        polarity: 'positive',
        requireLoSWitnesses: false
      }).state;
      const favorAfterVirtue = (getComponent(s, actorId, ComponentType.Religion) as ReligionComponent).favorScore;

      // Drop favor to threshold so one taboo pushes the Cleric into anathema (breaking cleric_patron_grace)
      const relPreTaboo = getComponent(s, actorId, ComponentType.Religion) as ReligionComponent;
      s = addComponent(s, actorId, { ...relPreTaboo, favorScore: -40 });

      s = evaluateWitnessedDeed(s, {
        actorId,
        deedTags: ['grave_desecration'],
        severity: 40,
        polarity: 'negative',
        requireLoSWitnesses: false
      }).state;
      const relAfterTaboo = getComponent(s, actorId, ComponentType.Religion) as ReligionComponent;

      return {
        source: resolvedSource,
        favorAfterVirtue,
        favorAfterTaboo: relAfterTaboo.favorScore,
        penanceAfterTaboo: relAfterTaboo.penanceDebt,
        taboosViolated: relAfterTaboo.taboosViolated,
        trackActive: isInvariantTrackActive(s, actorId, 'cleric_patron_grace')
      };
    };

    const beforeMigration = runDeedScenario(legacyCampaign);
    expect(beforeMigration.source).toBe('legacy_rules_adapter');
    expect(beforeMigration.favorAfterVirtue).toBe(14);
    expect(beforeMigration.penanceAfterTaboo).toBe(18);
    expect(beforeMigration.taboosViolated).toContain('grave_desecration');
    expect(beforeMigration.trackActive).toBe(false);

    const migratedCampaign = migrateLegacyDeityTenetsToRegistry(legacyCampaign);
    expect(migratedCampaign.deities?.['storm_lord']).toBeDefined();
    expect(Object.keys(migratedCampaign.rules.religion?.deityTenets ?? {}).length).toBe(0);

    const afterMigration = runDeedScenario(migratedCampaign);
    expect(afterMigration.source).toBe('deity_registry');
    expect(afterMigration.favorAfterVirtue).toBe(beforeMigration.favorAfterVirtue);
    expect(afterMigration.favorAfterTaboo).toBe(beforeMigration.favorAfterTaboo);
    expect(afterMigration.penanceAfterTaboo).toBe(beforeMigration.penanceAfterTaboo);
    expect(afterMigration.taboosViolated).toEqual(beforeMigration.taboosViolated);
    expect(afterMigration.trackActive).toBe(beforeMigration.trackActive);

    // Direct evaluateDeedAgainstActorReligion must not fall back to phantom hardcoded sets on undeclared tags
    let bareState = buildOpenRoom(buildGameState(migratedCampaign, 21931));
    const bareActor = getPlayerEntityId(bareState)!;
    bareState = upsertActorReligion(bareState, bareActor, 'undeclared_deity');
    const unchanged = evaluateDeedAgainstActorReligion(bareState, {
      actorId: bareActor,
      deedTags: ['charity'],
      polarity: 'positive'
    });
    expect((getComponent(unchanged, bareActor, ComponentType.Religion) as ReligionComponent).favorScore).toBe(0);

    // Duplicate declarations in BOTH campaign.deities and rules.religion.deityTenets fail both validator and loader
    const duplicateCampaign = loadCampaignFromDisk('default', { deepClone: true });
    duplicateCampaign.manifest = { ...duplicateCampaign.manifest, id: 'm219-dup-deity' };
    duplicateCampaign.deities = {
      ...duplicateCampaign.deities,
      storm_lord: migratedCampaign.deities!['storm_lord']!
    };
    duplicateCampaign.rules = {
      ...duplicateCampaign.rules,
      religion: {
        deityTenets: {
          storm_lord: {
            tabooDeedTags: ['cowering'],
            virtueDeedTags: ['storm_offering']
          }
        }
      }
    };
    const dupReport = await validateCampaign(duplicateCampaign);
    expect(dupReport.errors.some((e) => e.path.includes('rules.religion.deityTenets.storm_lord'))).toBe(true);
    await expect(
      withMockedDiskCampaignFetch('m219-dup-deity', duplicateCampaign, () => loadCampaign('m219-dup-deity'))
    ).rejects.toThrow(/Invalid religion declarations/);
  });
});
