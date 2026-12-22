import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { renderToString } from 'preact-render-to-string';
import { processSelectDialogueOptionIntent } from '../../src/actions/dialogue.actions.ts';
import {
  DEFAULT_RENOWN_SKILL_MODIFIERS,
  OPINION_MOD_BRIBE_ATTEMPT_ID
} from '../../src/constants/reputation.constants.ts';
import { CURRENT_SAVE_SCHEMA_VERSION } from '../../src/constants/save.constants.ts';
import { DEED_TAG } from '../../src/constants/social.constants.ts';
import { addComponent, getComponent, removeComponent } from '../../src/core/ecs/ecs_core.ts';
import { createDefaultMemoryComponent } from '../../src/core/ecs/ecs_display.ts';
import { spawnItem } from '../../src/core/ecs/ecs_item_promoter.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { clearInputQueue } from '../../src/core/input_queue.ts';
import { PresentationDomain } from '../../src/core/presentation_queue.ts';
import { deserializeGameState, IncompatibleSaveVersionError, serializeGameState } from '../../src/core/save.ts';
import { validateCampaign } from '../../src/editor/campaign_validator.ts';
import { buildInspectTooltip } from '../../src/rendering/inspect_tooltip.ts';
import { uiStore } from '../../src/rendering/ui/core/ui_store.ts';
import { DebugOverlay } from '../../src/rendering/ui/modals/DebugOverlay.tsx';
import { classicRulesetContract } from '../../src/rulesets/classic/classic_ruleset.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import {
  applyCharacterCreationToPlayer,
  type CharacterCreationDraft
} from '../../src/rulesets/dnd35e/character_builder.ts';
import { evaluateActorSkillCheck } from '../../src/rulesets/dnd35e/skills/skill_verb_helpers.ts';
import {
  classifyActorWantedTier,
  computeActorWantedSummary,
  computeJailDurationTurns,
  getActiveBountiesForActor,
  getEffectiveActorBountiesForGuard,
  resolveGuardBountySettlement
} from '../../src/systems/crime.system.ts';
import { addEntityCurrency, getEntityCurrencyBalance } from '../../src/systems/currency.system.ts';
import { resolveDialogueTree, startDialogue } from '../../src/systems/dialogue.system.ts';
import { applyIdentityMask, evaluateDisguiseSuspicion } from '../../src/systems/disguise.system.ts';
import { grantAndEquipItemToActor } from '../../src/systems/inventory.system.ts';
import {
  classifyFameTier,
  classifyInfamyTier,
  evaluateWitnessedDeed,
  getEffectiveFame,
  getEffectiveInfamy,
  processReputationOnKill,
  recordActorRenownDelta
} from '../../src/systems/reputation.system.ts';
import { evaluateDeedReactionRules, projectDeedTargetTags } from '../../src/systems/social/deed_reaction.ts';
import { computeDirectedOpinion } from '../../src/systems/social/opinion_calculator.ts';
import { buildDialogueContextFactBag, resetProceduralDialogueCooldownCache } from '../../src/systems/social/procedural_dialogue.ts';
import { executeSocialAction } from '../../src/systems/social/social_action_executor.ts';
import { getDirectedSocialEdge } from '../../src/systems/social/social_graph.system.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type IdentityMaskComponent,
  type InventoryComponent,
  type MemoryComponent
} from '../../src/types/components.types.ts';
import { type EntityId, type GameState, type Tile, UIMode } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const CACHED_DND35E_CAMPAIGN = loadCampaignFromDisk('dnd35e-crypt');

function buildOpenTestRoom(state: GameState, width = 16, height = 16): GameState {
  const tiles: Tile[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const isBorder = x === 0 || y === 0 || x === width - 1 || y === height - 1;
      tiles.push({
        type: isBorder ? 'stone_wall' : 'stone_floor',
        tileId: isBorder ? 'stone_wall' : 'stone_floor',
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

function buildLiveDnD35eState(seed = 7208): {
  readonly state: GameState;
  readonly campaign: ReturnType<typeof loadCampaignFromDisk>;
  readonly playerId: EntityId;
} {
  const campaign = CACHED_DND35E_CAMPAIGN;
  let state = buildOpenTestRoom(buildGameState(campaign, seed));
  const playerId = state.entities.find((id) => getComponent(state, id, ComponentType.Player) !== undefined)!;

  const draft: CharacterCreationDraft = {
    characterName: 'Valerius',
    raceId: 'human',
    classId: 'paladin',
    alignment: 'LG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 32,
    baseAbilityScores: { str: 14, dex: 12, con: 14, int: 12, wis: 14, cha: 16 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { diplomacy: 4, gather_information: 4, intimidate: 4 },
    selectedFeats: ['power_attack'],
    knownSpells: [],
    equipmentPackageId: 'custom',
    equipmentMode: 'custom',
    customEquipmentItems: []
  };

  state = applyCharacterCreationToPlayer(state, playerId, draft);
  state = addComponent(state, playerId, { type: ComponentType.Position, x: 4, y: 4, z: 0 });
  state = addComponent(state, playerId, { type: ComponentType.Faction, factionId: 'player' });
  state = addComponent(state, playerId, createDefaultMemoryComponent());
  state = addEntityCurrency(state, playerId, 2000).state;

  return { state, campaign, playerId };
}

function spawnActor(
  state: GameState,
  templateId: string,
  x: number,
  y: number,
  factionId: string,
  extraTags: ReadonlyArray<string> = []
): { readonly state: GameState; readonly entityId: EntityId } {
  const fallbackActor =
    Object.values(state.campaign.entities).find((tpl) => tpl.isActor && tpl.id !== 'player')?.id ?? 'scholar';
  const resolvedTpl = state.campaign.entities[templateId] ? templateId : fallbackActor;
  let [nextState, entityId] = spawnEntity(state, resolvedTpl, x, y);
  nextState = addComponent(nextState, entityId, { type: ComponentType.Position, x, y, z: 0 });
  nextState = addComponent(nextState, entityId, { type: ComponentType.Faction, factionId });
  nextState = addComponent(nextState, entityId, { type: ComponentType.Attitude, attitude: 'indifferent' });
  nextState = addComponent(nextState, entityId, { type: ComponentType.Actor, energy: 100, speed: 100 });
  if (extraTags.length > 0) {
    nextState = addComponent(nextState, entityId, { type: ComponentType.Tags, tags: [...extraTags] });
  }
  if (!getComponent(nextState, entityId, ComponentType.Memory)) {
    nextState = addComponent(nextState, entityId, createDefaultMemoryComponent());
  }
  return { state: nextState, entityId };
}

describe('Milestone 208: Unified DeedReactionRule Engine, Orthogonal Fame/Infamy & Jurisdictional Crime/Bounty SPOC', () => {
  beforeEach(() => {
    clearInputQueue();
    resetProceduralDialogueCooldownCache();
  });

  afterEach(() => {
    clearInputQueue();
    resetProceduralDialogueCooldownCache();
  });

  test('1. DeedReactionRule + projectDeedTargetTags + hostile kill routing + orthogonal Fame & Infamy', () => {
    const base = buildLiveDnD35eState(7208);
    let state = {
      ...base.state,
      currentAreaId: 'safe_hub'
    };
    const { playerId } = base;

    // Spawn a town watchman with individualized DeedReactionRules admiring Hextor-slaying & disliking necromancy
    const guardSpawn = spawnActor(state, 'town_guard', 6, 4, 'town', ['role:guard', 'guard']);
    state = guardSpawn.state;
    const guardMem = getComponent(state, guardSpawn.entityId, ComponentType.Memory) as MemoryComponent;
    state = addComponent(state, guardSpawn.entityId, {
      ...guardMem,
      deedReactionRules: [
        {
          id: 'hate_hextor',
          label: 'Slay servant of Hextor',
          polarity: 'approve',
          severity: 'major',
          deedTagsAny: [DEED_TAG.Kill],
          deedTagsAll: [],
          effectTagsAny: [],
          targetTagsAny: ['deity:hextor'],
          targetTagsAll: [],
          targetTagsNone: [],
          opinionDelta: 15,
          standingDelta: 0,
          fameDelta: 20,
          infamyDelta: 0,
          favorDelta: 0,
          penanceAdded: 0,
          addsPersonalGrudge: false,
          barkText: 'Well struck against Hextor!'
        },
        {
          id: 'revile_necromancy',
          label: 'Detest dark sorcery',
          polarity: 'disapprove',
          severity: 'major',
          deedTagsAny: [DEED_TAG.Necromancy],
          deedTagsAll: [],
          effectTagsAny: ['school:necromancy'],
          targetTagsAny: [],
          targetTagsAll: [],
          targetTagsNone: [],
          opinionDelta: -20,
          standingDelta: 0,
          fameDelta: 0,
          infamyDelta: 30,
          favorDelta: 0,
          penanceAdded: 0,
          addsPersonalGrudge: true
        }
      ]
    });

    // Spawn a hostile Bandit cultist of Hextor in Los
    const hextorCultist = spawnActor(state, 'bandit', 7, 4, 'bandits', ['type:humanoid']);
    state = hextorCultist.state;
    state = addComponent(state, hextorCultist.entityId, {
      type: ComponentType.Attitude,
      attitude: 'hostile'
    });
    state = addComponent(state, hextorCultist.entityId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'hextor',
      favorScore: 20,
      penanceDebt: 0,
      taboosViolated: []
    });

    // Verify Layer A target tag projection includes faction, deity, and Ruleset tags
    const targetTags = projectDeedTargetTags(state, hextorCultist.entityId, 'bandits');
    expect(targetTags).toContain('faction:bandits');
    expect(targetTags).toContain('deity:hextor');
    expect(targetTags).toContain('type:humanoid');
    const playerTags = projectDeedTargetTags(state, playerId);
    expect(playerTags).toContain('alignment:lg');
    expect(playerTags).toContain('race:human');

    const agg = evaluateDeedReactionRules(
      (getComponent(state, guardSpawn.entityId, ComponentType.Memory) as MemoryComponent).deedReactionRules!,
      [DEED_TAG.Kill, DEED_TAG.KillHostile],
      [],
      targetTags
    );
    expect(agg.matchedRules.length).toBe(1);
    expect(agg.opinionDelta).toBe(15);
    expect(agg.fameDelta).toBe(20);

    // Execute hostile kill via processReputationOnKill -> must fire town law_profile heroic fame + guard opinion/fame without penalty
    state = processReputationOnKill(state, hextorCultist.entityId, playerId);

    // Safe Hub Watch Code (+10 fame) + Watchman rule (+20 fame) = +30 Fame (`known`)
    expect(getEffectiveFame(state, playerId)).toBeGreaterThanOrEqual(30);
    expect(classifyFameTier(getEffectiveFame(state, playerId))).toBe('known');
    expect(getEffectiveInfamy(state, playerId)).toBe(0);

    // Watchman gained positive opinion toward player from individual DeedReactionRule
    const edge = getDirectedSocialEdge(state, guardSpawn.entityId, playerId);
    expect(edge?.opinionModifiers.some((m) => m.modifierId.startsWith('deed_reaction_hate_hextor'))).toBe(true);

    // Now player commits a witnessed Necromancy + effectTags act -> Infamy grows orthogonally, Fame NEVER decreases!
    const fameBefore = getEffectiveFame(state, playerId);
    const necRes = evaluateWitnessedDeed(state, {
      actorId: playerId,
      targetEntityId: guardSpawn.entityId,
      targetFactionId: 'town',
      deedTags: [DEED_TAG.Necromancy],
      effectTags: ['school:necromancy'],
      severity: 55,
      polarity: 'negative'
    });
    state = necRes.state;
    expect(getEffectiveFame(state, playerId)).toBe(fameBefore);
    expect(getEffectiveInfamy(state, playerId)).toBeGreaterThanOrEqual(30);
    expect(classifyInfamyTier(getEffectiveInfamy(state, playerId))).toBe('shady');
    expect(getActiveBountiesForActor(state, playerId).length).toBe(1);
    expect(getActiveBountiesForActor(state, playerId)[0]!.totalFineUnits).toBe(250);
  });

  test('2. Disguise Alias Crime Isolation + expose_secret & Blown Disguise Bounty Linking', () => {
    const base = buildLiveDnD35eState(7209);
    let state = {
      ...base.state,
      currentAreaId: 'safe_hub'
    };
    const { playerId } = base;

    // Spawn guard outside initial crime witness radius (14,14) with neutral honesty so a moderate failed bribe cools attitude without flipping hostile
    const guard = spawnActor(state, 'town_guard', 14, 14, 'town', ['role:guard']);
    state = guard.state;
    const baseGuardMem = getComponent(state, guard.entityId, ComponentType.Memory) as MemoryComponent;
    state = addComponent(state, guard.entityId, {
      ...baseGuardMem,
      values: { ...(baseGuardMem.values ?? {}), honesty: 0 }
    });
    const witness = spawnActor(state, 'villager', 5, 5, 'town', []);
    state = witness.state;

    // 1. Player wears IdentityMask with explicit aliasId
    state = applyIdentityMask(state, playerId, 'bandits', 20, {
      maxSuspicion: 100,
      aliasId: 'alias_crimson_cloak',
      aliasDisplayName: 'Crimson Cloak'
    });
    const mask = getComponent(state, playerId, ComponentType.IdentityMask) as IdentityMaskComponent;
    expect(mask.aliasId).toBe('alias_crimson_cloak');

    // 2. Witnessed non-lethal theft while masked (< maxSuspicion): bounty & secret recorded under aliasId ONLY
    const theftRes = evaluateWitnessedDeed(state, {
      actorId: playerId,
      targetEntityId: witness.entityId,
      targetFactionId: 'town',
      deedTags: [DEED_TAG.Theft],
      severity: 55,
      polarity: 'negative',
      isKill: false,
      createSecretIfUnexposed: true,
      secretCategory: 'crime',
      secretSummary: 'Crimson Cloak robbed a merchant.'
    });
    state = theftRes.state;
    expect(theftRes.disguiseBlockedPublicFallout).toBe(true);
    expect(theftRes.createdSecretId).toBeDefined();
    expect(state.socialSecrets?.[theftRes.createdSecretId!]?.linkedAliasId).toBe('alias_crimson_cloak');

    // Alias bounty exists under 'safe_hub_town_law::alias_crimson_cloak' with offenderEntityId omitted
    const aliasBounty = state.bounties?.['safe_hub_town_law::alias_crimson_cloak'];
    expect(aliasBounty).toBeDefined();
    expect(aliasBounty?.offenderEntityId).toBeUndefined();
    expect(aliasBounty?.totalFineUnits).toBe(50);

    // While player still wears the Crimson Cloak mask, guards see the warrant on the mask; once unmasked, guard doesn't recognize them!
    expect(getEffectiveActorBountiesForGuard(state, playerId, guard.entityId).length).toBe(1);
    const unmaskedTemp = removeComponent(state, playerId, ComponentType.IdentityMask);
    expect(getEffectiveActorBountiesForGuard(unmaskedTemp, playerId, guard.entityId).length).toBe(0);

    // 3a. Exposing the secret via live executeSocialAction('expose_secret') links alias bounties to trueEntityId!
    const exposedRes = executeSocialAction(state, witness.entityId, playerId, 'expose_secret', {
      secretId: theftRes.createdSecretId!
    });
    const stateAfterExpose = exposedRes.state;
    const unmaskedAfterExpose = removeComponent(stateAfterExpose, playerId, ComponentType.IdentityMask);
    const guardBountiesAfterExpose = getEffectiveActorBountiesForGuard(
      unmaskedAfterExpose,
      playerId,
      guard.entityId
    );
    expect(guardBountiesAfterExpose.length).toBe(1);
    expect(guardBountiesAfterExpose[0]?.offenderEntityId).toBe(playerId);

    // 3b. Separately verify evaluateDisguiseSuspicion blowing disguise also links alias bounties cleanly
    const blownRes = evaluateDisguiseSuspicion(state, playerId, { suspicionDelta: 100 });
    expect(blownRes.blown).toBe(true);
    expect(getEffectiveActorBountiesForGuard(blownRes.state, playerId, guard.entityId).length).toBe(1);
    expect(getEffectiveActorBountiesForGuard(blownRes.state, playerId, guard.entityId)[0]?.offenderEntityId).toBe(
      playerId
    );
  });

  test('3. Guard Dialogue Warrant Node + Three-Way Settlement (Pay Fine, Contextual Bribe, Scaled Jail) Preserves Infamy & Grudges', () => {
    const base = buildLiveDnD35eState(7210);
    let state = {
      ...base.state,
      currentAreaId: 'safe_hub'
    };
    const { playerId } = base;

    // Spawn guard outside initial crime witness radius (14,14) with neutral honesty so a moderate failed bribe cools attitude without flipping hostile
    const guard = spawnActor(state, 'town_guard', 14, 14, 'town', ['role:guard']);
    state = guard.state;
    const baseGuardMem = getComponent(state, guard.entityId, ComponentType.Memory) as MemoryComponent;
    state = addComponent(state, guard.entityId, {
      ...baseGuardMem,
      values: { ...(baseGuardMem.values ?? {}), honesty: 0 }
    });
    const witness = spawnActor(state, 'villager', 5, 5, 'town', []);
    state = witness.state;

    // Spawn a stolen-tagged item inside player's inventory to verify confiscation behavior
    const stolenDefId = Object.keys(state.campaign.items)[0]!;
    const [withItemState, stolenItemId] = spawnItem(state, stolenDefId, 4, 4);
    state = removeComponent(withItemState, stolenItemId, ComponentType.Position);
    state = addComponent(state, stolenItemId, { type: ComponentType.Tags, tags: ['stolen'] });
    const pInv = getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(state, playerId, {
      ...pInv,
      items: [...pInv.items, stolenItemId]
    });

    // Commit theft witnessed ONLY by the civilian witness (50gp fine, +10 Infamy, confiscateStolen: true, witness grudge)
    state = evaluateWitnessedDeed(state, {
      actorId: playerId,
      targetEntityId: witness.entityId,
      targetFactionId: 'town',
      deedTags: [DEED_TAG.Theft],
      severity: 55,
      polarity: 'negative',
      explicitWitnessIds: [witness.entityId]
    }).state;

    const preInfamy = getEffectiveInfamy(state, playerId);
    expect(preInfamy).toBeGreaterThan(0);
    const witnessGrudgesBefore = (getComponent(state, witness.entityId, ComponentType.Memory) as MemoryComponent)
      .grudges;
    expect(witnessGrudgesBefore).toContain(String(playerId));

    // Verify Ruskin DialogueContextFactBag & Guard Wanted Opener
    const factBag = buildDialogueContextFactBag(state, guard.entityId, playerId);
    expect(factBag['speaker.isGuard']).toBe(true);
    expect(factBag['listener.activeBountyFine']).toBe(50);
    expect(classifyActorWantedTier(50)).toBe('petty');

    // Verify Procedural Hub Dialogue injects [Address Active Warrant...]
    const dlg = startDialogue(state, guard.entityId);
    state = dlg.state;
    const hubTree = resolveDialogueTree(state, state.activeDialogue!.treeId, guard.entityId)!;
    const rootNode = hubTree.nodes[hubTree.startNodeId]!;
    expect(rootNode.options.some((o) => o.id === 'hub_root_guard_warrant')).toBe(true);
    const warrantNode = hubTree.nodes['__hub_guard_warrant__']!;
    expect(warrantNode.options.some((o) => o.id === 'hub_guard_warrant_pay_fine')).toBe(true);
    expect(warrantNode.options.some((o) => o.id === 'hub_guard_warrant_bribe')).toBe(true);
    expect(warrantNode.options.some((o) => o.id === 'hub_guard_warrant_jail')).toBe(true);

    // Also test Contextual Failed Bribe (normal failure on neutral guard drops opinion without flipping hostile)
    const failBribeRes = resolveGuardBountySettlement(state, playerId, guard.entityId, 'safe_hub_town_law', 'bribe', {
      forcedRoll: 5
    });
    expect(failBribeRes.success).toBe(false);
    expect(failBribeRes.turnedHostile).toBe(false);
    const edgeAfterFailedBribe = getDirectedSocialEdge(failBribeRes.state, guard.entityId, playerId);
    expect(edgeAfterFailedBribe?.opinionModifiers.some((m) => m.modifierId === OPINION_MOD_BRIBE_ATTEMPT_ID)).toBe(
      true
    );
    const opinionAfterBribe = computeDirectedOpinion(failBribeRes.state, guard.entityId, playerId).total;
    expect(opinionAfterBribe).toBeLessThan(0);

    // High-honesty guard already disliking player CAN tip to hostile contextually when bribe fails badly!
    let strictState = addComponent(state, guard.entityId, {
      ...(getComponent(state, guard.entityId, ComponentType.Memory) as MemoryComponent),
      values: { honesty: 45 }
    });
    strictState = evaluateWitnessedDeed(strictState, {
      actorId: playerId,
      targetEntityId: guard.entityId,
      targetFactionId: 'town',
      deedTags: [DEED_TAG.Assault],
      severity: 70,
      polarity: 'negative',
      explicitWitnessIds: [guard.entityId]
    }).state;
    const strictFail = resolveGuardBountySettlement(
      strictState,
      playerId,
      guard.entityId,
      'safe_hub_town_law',
      'bribe',
      { forcedRoll: 1 }
    );
    expect(strictFail.turnedHostile).toBe(true);

    // Successful Bribe on normal state: costs 65% of 50 = 33gp, keeps stolen item, leaves Infamy & grudges intact!
    const preBribeGold = getEntityCurrencyBalance(state, playerId);
    const bribeSuccess = resolveGuardBountySettlement(state, playerId, guard.entityId, 'safe_hub_town_law', 'bribe', {
      forcedRoll: 20
    });
    expect(bribeSuccess.success).toBe(true);
    expect(preBribeGold - getEntityCurrencyBalance(bribeSuccess.state, playerId)).toBe(33);
    expect(
      (getComponent(bribeSuccess.state, playerId, ComponentType.Inventory) as InventoryComponent).items
    ).toContain(stolenItemId);
    expect(getEffectiveInfamy(bribeSuccess.state, playerId)).toBe(preInfamy);

    // Test Live UI dialogue [Pay Fine] flow via processSelectDialogueOptionIntent: clears warrant & confiscates stolen item!
    const openWarrant = processSelectDialogueOptionIntent(state, {
      type: IntentType.SelectDialogueOption,
      entityId: playerId,
      optionId: 'hub_root_guard_warrant'
    });
    const preFineGold = getEntityCurrencyBalance(openWarrant.state, playerId);
    const payFineRes = processSelectDialogueOptionIntent(openWarrant.state, {
      type: IntentType.SelectDialogueOption,
      entityId: playerId,
      optionId: 'hub_guard_warrant_pay_fine'
    });
    expect(getEffectiveActorBountiesForGuard(payFineRes.state, playerId, guard.entityId).length).toBe(0);
    expect(preFineGold - getEntityCurrencyBalance(payFineRes.state, playerId)).toBe(50);
    expect((getComponent(payFineRes.state, playerId, ComponentType.Inventory) as InventoryComponent).items).not.toContain(
      stolenItemId
    );
    expect(getEffectiveInfamy(payFineRes.state, playerId)).toBe(preInfamy);
    expect((getComponent(payFineRes.state, witness.entityId, ComponentType.Memory) as MemoryComponent).grudges).toContain(
      String(playerId)
    );

    // Test Serve Jail scaling + advanceWorldTimeBulk
    const turnBeforeJail = state.globalTurn;
    const jailRes = resolveGuardBountySettlement(state, playerId, guard.entityId, 'safe_hub_town_law', 'serve_jail');
    expect(jailRes.success).toBe(true);
    expect((jailRes.jailTurnsServed ?? 0)).toBeGreaterThanOrEqual(200); // 50 fine * 4 turnsPerFineUnit = 200
    expect(jailRes.state.globalTurn - turnBeforeJail).toBe(jailRes.jailTurnsServed!);
    expect(getEffectiveInfamy(jailRes.state, playerId)).toBe(preInfamy);
  });

  test('4. D&D 3.5e Renown Skill Modifiers (Default + Custom Campaign Table), Cache Invalidation, DebugOverlay & Save v4 Round-Trip', () => {
    const base = buildLiveDnD35eState(7211);
    let state = {
      ...base.state,
      currentAreaId: 'safe_hub'
    };
    const { playerId } = base;

    const baselineDag = evaluateDnD35eEntityDAG(state, playerId)!;
    const baselineDipMod = evaluateActorSkillCheck(state, playerId, 'diplomacy', 15, 'take10').check.totalModifier;
    const baselineIntimMod = evaluateActorSkillCheck(state, playerId, 'intimidate', 15, 'take10').check.totalModifier;
    expect(baselineDag).toBeDefined();

    // Grant Renowned Fame (+2 Diplomacy & Gather Info) and Feared Infamy (+2 Intimidate, -1 Diplomacy)
    state = recordActorRenownDelta(state, playerId, { fameDelta: 80, infamyDelta: 80, factionId: 'town' });
    expect(classifyFameTier(getEffectiveFame(state, playerId))).toBe('renowned');
    expect(classifyInfamyTier(getEffectiveInfamy(state, playerId))).toBe('feared');

    const renownDipMod = evaluateActorSkillCheck(state, playerId, 'diplomacy', 15, 'take10').check.totalModifier;
    const renownIntimMod = evaluateActorSkillCheck(state, playerId, 'intimidate', 15, 'take10').check.totalModifier;
    const expectedDipDelta =
      (DEFAULT_RENOWN_SKILL_MODIFIERS.fame?.['renowned']?.diplomacy ?? 0) +
      (DEFAULT_RENOWN_SKILL_MODIFIERS.infamy?.['feared']?.diplomacy ?? 0);
    const expectedIntimDelta = DEFAULT_RENOWN_SKILL_MODIFIERS.infamy?.['feared']?.intimidate ?? 0;

    expect(renownDipMod - baselineDipMod).toBe(expectedDipDelta); // +2 - 1 = +1
    expect(renownIntimMod - baselineIntimMod).toBe(expectedIntimDelta); // +2

    // Override campaign.rules.reputation.renownSkillModifiers declaratively -> takes immediate effect
    const customCampaignState: GameState = {
      ...state,
      campaign: {
        ...state.campaign,
        rules: {
          ...state.campaign.rules,
          reputation: {
            ...state.campaign.rules.reputation,
            renownSkillModifiers: {
              fame: { renowned: { diplomacy: 5, gatherInformation: 4, intimidate: 1 } },
              infamy: { feared: { diplomacy: 0, gatherInformation: 0, intimidate: 6 } }
            }
          }
        }
      }
    };
    const customDipMod = evaluateActorSkillCheck(customCampaignState, playerId, 'diplomacy', 15, 'take10').check
      .totalModifier;
    const customIntimMod = evaluateActorSkillCheck(customCampaignState, playerId, 'intimidate', 15, 'take10').check
      .totalModifier;
    expect(customDipMod - baselineDipMod).toBe(5);
    expect(customIntimMod - baselineIntimMod).toBe(7); // +1 from fame + +6 from infamy

    // File a bounty so DebugOverlay + Save v4 inspect everything live
    const guard = spawnActor(state, 'town_guard', 6, 4, 'town', ['role:guard']);
    state = guard.state;
    state = evaluateWitnessedDeed(state, {
      actorId: playerId,
      targetEntityId: guard.entityId,
      targetFactionId: 'town',
      deedTags: [DEED_TAG.Assault],
      severity: 55,
      polarity: 'negative',
      explicitWitnessIds: [guard.entityId]
    }).state;
    expect(computeActorWantedSummary(state, playerId).wantedTier).toBe('wanted');

    // Inspect tooltip remains strictly diegetic (never prints raw Fame/Infamy numbers or bounty totals)
    const inspectState: GameState = {
      ...state,
      inspectMode: { active: true, x: 6, y: 4, z: 0 }
    };
    const tip = buildInspectTooltip(inspectState, 0, 0, 80, 40);
    expect(tip).toBeDefined();
    const tipBlob = JSON.stringify(tip ?? {});
    expect(tipBlob).not.toContain('Fame=');
    expect(tipBlob).not.toContain('Infamy=');

    // DebugOverlay SSR exposes Fame, Infamy, and Bounties cleanly
    const debugState: GameState = { ...inspectState, uiMode: UIMode.Debug };
    uiStore.requestDebugConsoleFocus({ tab: 'social' });
    uiStore.syncFromPresenter(debugState, false, new Set([PresentationDomain.Debug]));
    const html = renderToString(<DebugOverlay />);
    uiStore.clearDebugConsoleFocus();
    expect(html).toContain('Fame=');
    expect(html).toContain('Infamy=');
    expect(html).toContain('Bounties &amp; Warrants');

    // Save v5 round-trip + v4 rejection
    const serialized = serializeGameState(state);
    expect(serialized.saveSchemaVersion).toBe(CURRENT_SAVE_SCHEMA_VERSION);
    expect(CURRENT_SAVE_SCHEMA_VERSION).toBe(5);
    expect(() => deserializeGameState({ ...serialized, saveSchemaVersion: 4 }, state.campaign, 'dnd35e-crypt')).toThrow(
      IncompatibleSaveVersionError
    );

    const reloaded = deserializeGameState(serialized, state.campaign, 'dnd35e-crypt');
    expect(getEffectiveFame(reloaded, playerId)).toBe(80);
    expect(getEffectiveInfamy(reloaded, playerId)).toBeGreaterThanOrEqual(80);
    expect(getActiveBountiesForActor(reloaded, playerId).length).toBe(1);
    expect(UIMode.Game).toBeDefined();
  });

  test('5. Audit Regressions: Currency formatting, Jail override SPOC, Classic bluff penalty, Unequip confiscation SPOC, Area crime fallback & LawProfile validation', async () => {
    const base = buildLiveDnD35eState(7212);
    let state = {
      ...base.state,
      currentAreaId: 'safe_hub'
    };
    const { playerId } = base;

    const guard = spawnActor(state, 'town_guard', 14, 14, 'town', ['role:guard']);
    state = guard.state;
    const witness = spawnActor(state, 'scholar', 5, 5, 'town', []);
    state = witness.state;

    // 1. Area-wide witnessed necromancy with targetFactionId === undefined still files bounty under safe_hub's areaLawProfile
    state = evaluateWitnessedDeed(state, {
      actorId: playerId,
      deedTags: [DEED_TAG.Necromancy],
      severity: 55,
      polarity: 'negative',
      explicitWitnessIds: [witness.entityId]
    }).state;
    const necWarrant = getActiveBountiesForActor(state, playerId).find((b) => b.jurisdictionId === 'safe_hub_town_law');
    expect(necWarrant).toBeDefined();
    expect(necWarrant?.totalFineUnits).toBe(250);

    // 2. Classic bluff skill modifier surfaces Infamy negative Diplomacy penalty (never masked to 0 by Math.max)
    const classicInfamousState = recordActorRenownDelta(state, playerId, { infamyDelta: 160 });
    expect(classifyInfamyTier(getEffectiveInfamy(classicInfamousState, playerId))).toBe('notorious');
    expect(classicRulesetContract.getActorSkillModifier?.(classicInfamousState, playerId, 'bluff')).toBe(-2);

    // 3. Guard warrant dialogue node reflects jailTurnsOverride via shared computeJailDurationTurns SPOC
    const overrideState: GameState = {
      ...state,
      campaign: {
        ...state.campaign,
        lawProfiles: {
          ...state.campaign.lawProfiles,
          safe_hub_town_law: {
            ...state.campaign.lawProfiles['safe_hub_town_law']!,
            offenses: state.campaign.lawProfiles['safe_hub_town_law']!.offenses.map((o) =>
              o.id === 'necromancy' ? { ...o, jailTurnsOverride: 28800, confiscateStolen: true } : o
            )
          }
        }
      }
    };
    const necOverrideWarrant = getActiveBountiesForActor(overrideState, playerId)[0]!;
    expect(
      computeJailDurationTurns(necOverrideWarrant, overrideState.campaign.lawProfiles['safe_hub_town_law'])
    ).toBe(28800);
    const dlg = startDialogue(overrideState, guard.entityId);
    const hubTree = resolveDialogueTree(dlg.state, dlg.state.activeDialogue!.treeId, guard.entityId)!;
    const jailOpt = hubTree.nodes['__hub_guard_warrant__']!.options.find((o) => o.id === 'hub_guard_warrant_jail')!;
    expect(jailOpt.text).toContain('2 days');

    // 4. Equip a real two-handed weapon ('greatsword') tagged 'stolen' and confiscate on pay_fine via processUnequipItemIntent SPOC
    const equipRes = grantAndEquipItemToActor(state, playerId, 'greatsword');
    expect(equipRes.equipped).toBe(true);
    expect(equipRes.itemEntityId).toBeDefined();
    let gearState = addComponent(equipRes.state, equipRes.itemEntityId!, {
      type: ComponentType.Tags,
      tags: ['stolen']
    });
    gearState = {
      ...gearState,
      bounties: {
        ...gearState.bounties,
        [necWarrant!.bountyId]: {
          ...necWarrant!,
          confiscateStolen: true
        }
      }
    };
    const equipBefore = getComponent(gearState, playerId, ComponentType.Equipment) as EquipmentComponent;
    expect(equipBefore.slots.some((s) => s.equippedItem === equipRes.itemEntityId!)).toBe(true);
    expect(equipBefore.slots.some((s) => s.occupiedBySlotId !== undefined)).toBe(true);

    const fineRes = resolveGuardBountySettlement(gearState, playerId, guard.entityId, 'safe_hub_town_law', 'pay_fine');
    expect(fineRes.success).toBe(true);
    expect(fineRes.confiscatedCount).toBe(1);
    const equipAfter = getComponent(fineRes.state, playerId, ComponentType.Equipment) as EquipmentComponent;
    expect(equipAfter.slots.some((s) => s.equippedItem !== null)).toBe(false);
    expect(equipAfter.slots.some((s) => s.occupiedBySlotId !== undefined)).toBe(false);
    expect((getComponent(fineRes.state, playerId, ComponentType.Inventory) as InventoryComponent).items).not.toContain(
      equipRes.itemEntityId!
    );

    // 5. Log messages format currency using D&D 3.5e ruleset config ('2 gp, 5 sp' for 250cp, never '250gp')
    const lastMessages = fineRes.state.messages.slice(-5).map((m) => m.text).join(' | ');
    expect(lastMessages).not.toContain('250gp');
    expect(lastMessages).toContain('2gp');

    // 6. Campaign validator catches unknown factionId and unknown areaIds inside lawProfiles
    const badCampaign = {
      ...state.campaign,
      lawProfiles: {
        ...state.campaign.lawProfiles,
        broken_law: {
          ...state.campaign.lawProfiles['safe_hub_town_law']!,
          id: 'broken_law',
          factionId: 'nonexistent_faction',
          areaIds: ['nonexistent_area']
        }
      }
    };
    const report = await validateCampaign(badCampaign);
    expect(report.errors.some((e) => e.path === 'lawProfiles.broken_law.factionId')).toBe(true);
    expect(report.errors.some((e) => e.path === 'lawProfiles.broken_law.areaIds[0]')).toBe(true);
  });
});
