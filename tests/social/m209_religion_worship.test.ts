import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent, removeComponent } from '../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../src/core/ecs/ecs_item_promoter.ts';
import { confirmPendingSubTargetSelection } from '../../src/rendering/ui/modals/SubTargetPickerModal.tsx';
import { processApplyIntent } from '../../src/systems/apply.system.ts';
import { isInvariantTrackActive } from '../../src/systems/invariant_track.system.ts';
import {
  adoptOrSwitchPatronDeity,
  classifyDeityFavorTier,
  collectActiveDeityFavorBoons,
  offerAtAltarOrShrine,
  prayAtAltarOrShrine,
  previewAltarOfferingAffinity,
  resolveDeityDefinition,
  upsertActorReligion
} from '../../src/systems/religion.system.ts';
import { computeDirectedOpinion } from '../../src/systems/social/opinion_calculator.ts';
import { evaluateDeityRelationPolarity } from '../../src/systems/social/tag_affinity.ts';
import { processFireAimedIntent } from '../../src/systems/targeting.system.ts';
import { getEffectiveStats } from '../../src/utils/stats.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import {
  applyCharacterCreationToPlayer,
  type CharacterCreationDraft
} from '../../src/rulesets/dnd35e/character_builder.ts';
import {
  ComponentType,
  type FighterComponent,
  type InventoryComponent,
  type ReligionComponent,
  type StatusEffectsComponent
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

function buildLiveDnD35eState(seed = 20901): {
  readonly state: GameState;
  readonly playerId: EntityId;
} {
  let state = buildOpenTestRoom(buildGameState(CACHED_DND35E_CAMPAIGN, seed));
  const playerId = state.entities.find((id) => getComponent(state, id, ComponentType.Player) !== undefined)!;
  state = addComponent(state, playerId, {
    type: ComponentType.Position,
    x: 5,
    y: 5,
    z: 0
  });

  const draft: CharacterCreationDraft = {
    characterName: 'Aurelia',
    raceId: 'human',
    classId: 'cleric',
    alignment: 'NG',
    deityId: 'pelor',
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
  s1 = addComponent(s1, altarId, {
    type: ComponentType.Position,
    x,
    y,
    z: 0
  });
  s1 = addComponent(s1, altarId, {
    type: ComponentType.Tags,
    tags: ['altar', `deity:${deityId}`]
  });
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

function giveCustomItemToActor(
  state: GameState,
  actorId: EntityId,
  itemDefId: string,
  extraTags: ReadonlyArray<string> = []
): { readonly state: GameState; readonly itemEntityId: EntityId } {
  const existingDef = state.campaign.items[itemDefId];
  let s = state;
  if (!existingDef) {
    s = {
      ...s,
      campaign: {
        ...s.campaign,
        items: {
          ...s.campaign.items,
          [itemDefId]: {
            id: itemDefId,
            name: itemDefId,
            char: '!',
            fg: '#fff',
            category: 'consumable',
            weight: 1,
            value: 25,
            tags: [...extraTags]
          }
        }
      }
    };
  }
  let itemEntityId: EntityId;
  [s, itemEntityId] = spawnItem(s, itemDefId, 0, 0);
  s = removeComponent(s, itemEntityId, ComponentType.Position);
  const inv = getComponent(s, actorId, ComponentType.Inventory) as InventoryComponent;
  s = addComponent(s, actorId, {
    ...inv,
    items: [...inv.items, itemEntityId]
  });
  return { state: s, itemEntityId };
}

describe('Milestone 209 — Elona/Elin Worship Loop, DeityDefinition Registry, Offerings, Boons & Apostasy', () => {
  test('19 D&D 3.5e deities resolve via RulesetContract and encode shared tagAffinities, tabooTags, and inter-deity polarity', () => {
    const { state } = buildLiveDnD35eState();
    const pelor = resolveDeityDefinition(state, 'pelor');
    const nerull = resolveDeityDefinition(state, 'nerull');
    const heironeous = resolveDeityDefinition(state, 'heironeous');
    const hextor = resolveDeityDefinition(state, 'hextor');

    expect(pelor).toBeDefined();
    expect(nerull).toBeDefined();
    expect(heironeous).toBeDefined();
    expect(hextor).toBeDefined();
    expect(pelor?.patronKind).toBe('deity');
    expect(pelor?.domains).toContain('sun');
    expect(pelor?.domains).toContain('healing');

    // Pelor hates Nerull (-100 / taboo) and allies with Heironeous (+35, 'allied')
    expect(evaluateDeityRelationPolarity(pelor, 'nerull').score).toBe(-100);
    expect(evaluateDeityRelationPolarity(pelor, 'heironeous').polarity).toBe('allied');
    expect(evaluateDeityRelationPolarity(heironeous, 'hextor').score).toBe(-100);
  });

  test('Altar offer verb (direct toolEntityId and SubTargetPickerModal fallback) evaluates shared tagAffinities, consumes item, grants piety or smites on taboo', () => {
    let { state, playerId } = buildLiveDnD35eState();
    const { state: sWithAltar, altarId } = spawnAltar(state, 'pelor', 6, 5);
    state = sWithAltar;

    // 1. Loved offering: potion tagged with ['healing', 'sun']
    const { state: sWithSunPotion, itemEntityId: sunPotionId } = giveCustomItemToActor(
      state,
      playerId,
      'sun_healing_draught',
      ['healing', 'sun', 'light']
    );
    state = sWithSunPotion;

    const preview = previewAltarOfferingAffinity(state, 'pelor', sunPotionId);
    expect(preview.tier).toBe('loved');
    expect(preview.pietyDelta).toBeGreaterThanOrEqual(15);

    // Offer via ApplyIntent without toolEntityId -> opens SubTargetPickerModal
    state = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      target: { type: 'entity', entityId: altarId },
      verb: 'offer'
    }).state;
    expect(state.pendingSubTargetSelection).toBeDefined();
    const chosenCandidate = state.pendingSubTargetSelection?.candidates.find(
      (c) => c.subTargetId === `item:${sunPotionId}`
    );
    expect(chosenCandidate).toBeDefined();

    // Confirm sub-target via confirmPendingSubTargetSelection + FireAimedIntent
    state = confirmPendingSubTargetSelection(state, chosenCandidate!);
    state = processFireAimedIntent(state, {
      type: IntentType.FireAimed,
      entityId: playerId
    }).state;

    const relAfterFirstLoved = getComponent(state, playerId, ComponentType.Religion) as ReligionComponent;
    expect(relAfterFirstLoved.favorScore).toBeGreaterThanOrEqual(20);
    const invAfterLoved = getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent;
    expect(invAfterLoved.items).not.toContain(sunPotionId);

    // Direct toolEntityId offering pushes favor into 'favored' tier (>= 30)
    const { state: sWithSecondPotion, itemEntityId: sunPotion2Id } = giveCustomItemToActor(
      state,
      playerId,
      'sun_healing_draught_2',
      ['healing', 'sun', 'light']
    );
    state = processApplyIntent(sWithSecondPotion, {
      type: IntentType.Apply,
      entityId: playerId,
      target: { type: 'entity', entityId: altarId },
      verb: 'offer',
      toolEntityId: sunPotion2Id
    }).state;
    const relAfterLoved = getComponent(state, playerId, ComponentType.Religion) as ReligionComponent;
    expect(classifyDeityFavorTier(relAfterLoved)).toBe('favored');

    // 2. Unmatched item on strict deity (Hextor has acceptUnmatchedOfferings: false) is rejected without consuming item
    const { state: sWithHextorAltar, altarId: hextorAltarId } = spawnAltar(state, 'hextor', 5, 6);
    state = sWithHextorAltar;
    const { state: sWithRock, itemEntityId: rockId } = giveCustomItemToActor(state, playerId, 'plain_pebble', [
      'mundane_rock'
    ]);
    state = sWithRock;
    const rejectedOffer = offerAtAltarOrShrine(state, playerId, hextorAltarId, rockId);
    expect(rejectedOffer.accepted).toBe(false);
    expect(rejectedOffer.tier).toBe('rejected');
    expect((getComponent(rejectedOffer.state, playerId, ComponentType.Inventory) as InventoryComponent).items).toContain(
      rockId
    );

    // 3. Taboo item on Pelor's altar ('corpse', 'necromancy') consumes item, Tank favor, adds penance, and triggers anathemaRebuke damage!
    const { state: sWithCorpse, itemEntityId: corpseItemId } = giveCustomItemToActor(
      state,
      playerId,
      'profane_corpse_fetish',
      ['corpse', 'necromancy']
    );
    state = sWithCorpse;
    const hpBeforeTaboo = (getComponent(state, playerId, ComponentType.Fighter) as FighterComponent).hp;

    state = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      target: { type: 'entity', entityId: altarId },
      verb: 'offer',
      toolEntityId: corpseItemId
    }).state;
    const relAfterTaboo = getComponent(state, playerId, ComponentType.Religion) as ReligionComponent;
    expect(relAfterTaboo.penanceDebt).toBeGreaterThan(0);
    expect(relAfterTaboo.taboosViolated.length).toBeGreaterThan(0);
    expect(isInvariantTrackActive(state, playerId, 'cleric_patron_grace')).toBe(false);
    const hpAfterTaboo = (getComponent(state, playerId, ComponentType.Fighter) as FighterComponent).hp;
    expect(hpAfterTaboo).toBeLessThan(hpBeforeTaboo);

    // 4. Disliked offering (-20 tagAffinity) reduces favor without consuming the offered item
    let dislikedState: GameState = {
      ...state,
      campaign: {
        ...state.campaign,
        deities: {
          ...state.campaign.deities,
          finicky_patron: {
            id: 'finicky_patron',
            name: 'Finicky Patron',
            patronKind: 'deity',
            domains: ['knowledge'],
            tagAffinities: { trinket: -20 },
            tabooTags: [],
            acceptUnmatchedOfferings: true,
            offeringValueWeight: 1,
            deedReactionRules: [],
            favorTierBoons: {},
            whisperSnippets: []
          }
        }
      }
    };
    const { state: sWithFinickyAltar, altarId: finickyAltarId } = spawnAltar(dislikedState, 'finicky_patron', 6, 6);
    dislikedState = addComponent(sWithFinickyAltar, playerId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'finicky_patron',
      favorScore: 10,
      taboosViolated: [],
      penanceDebt: 0
    });
    const { state: sWithTrinket, itemEntityId: trinketId } = giveCustomItemToActor(
      dislikedState,
      playerId,
      'tacky_trinket',
      ['trinket']
    );
    const dislikedRes = offerAtAltarOrShrine(sWithTrinket, playerId, finickyAltarId, trinketId);
    expect(dislikedRes.success).toBe(false);
    expect(dislikedRes.accepted).toBe(false);
    expect(dislikedRes.tier).toBe('disliked');
    expect((getComponent(dislikedRes.state, playerId, ComponentType.Inventory) as InventoryComponent).items).toContain(
      trinketId
    );
    expect((getComponent(dislikedRes.state, playerId, ComponentType.Religion) as ReligionComponent).favorScore).toBeLessThan(
      10
    );
  });

  test('Favor-tier Layer B boons project provenance-tagged StatModifiers and Semantic Tags in both D&D 3.5e DAG and Classic stats, and revoke when favor drops', () => {
    let { state, playerId } = buildLiveDnD35eState();

    // Boost Pelor favor to 'chosen' (+80)
    state = addComponent(state, playerId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'pelor',
      favorScore: 80,
      taboosViolated: [],
      penanceDebt: 0
    });

    const boons = collectActiveDeityFavorBoons(state, playerId);
    expect(boons.some((b) => b.tier === 'chosen')).toBe(true);
    expect(boons.some((b) => b.sourcePath === 'religion:pelor/tier:chosen')).toBe(true);
    expect(boons.some((b) => b.boon.grantedTags.includes('deity_boon:pelor:chosen'))).toBe(true);

    // D&D 3.5e DAG projection
    const dagEval = evaluateDnD35eEntityDAG(state, playerId)!;
    expect(dagEval.selfTags).toContain('deity_boon:pelor:chosen');
    expect((dagEval.statModifiers ?? []).some((m) => m.sourcePath === 'religion:pelor/tier:chosen')).toBe(true);

    // Classic ruleset stat projection with campaign deity
    let classicState = {
      ...state,
      campaign: {
        ...state.campaign,
        rulesetId: 'classic',
        deities: {
          classic_war_god: {
            id: 'classic_war_god',
            name: 'Ares',
            patronKind: 'deity' as const,
            domains: ['war'],
            tagAffinities: { 'category:weapon': 60 },
            tabooTags: [],
            acceptUnmatchedOfferings: true,
            offeringValueWeight: 1,
            deedReactionRules: [],
            favorTierBoons: {
              favored: {
                dnd35eModifiers: [{ targetStat: 'attack', bonusType: 'sacred', value: 3 }],
                classicAttackBonus: 0,
                classicDefenseBonus: 0,
                grantedTags: ['boon:ares']
              }
            },
            whisperSnippets: []
          }
        }
      }
    };
    const baseClassicAttack = getEffectiveStats(classicState, playerId).attack;
    classicState = addComponent(classicState, playerId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'classic_war_god',
      favorScore: 40,
      taboosViolated: [],
      penanceDebt: 0
    });
    expect(getEffectiveStats(classicState, playerId).attack).toBe(baseClassicAttack + 3);

    // Drop favor to neutral (0) -> boon revokes immediately
    classicState = addComponent(classicState, playerId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'classic_war_god',
      favorScore: 0,
      taboosViolated: [],
      penanceDebt: 0
    });
    expect(getEffectiveStats(classicState, playerId).attack).toBe(baseClassicAttack);
  });

  test('Cooldown-gated prayer intervention heals/blesses favored worshippers, while rival altar conversion and apostasy trigger wrath', () => {
    let { state, playerId } = buildLiveDnD35eState();
    const { state: sWithPelorAltar, altarId: pelorAltarId } = spawnAltar(state, 'pelor', 6, 5);
    const { state: sWithNerullAltar, altarId: nerullAltarId } = spawnAltar(sWithPelorAltar, 'nerull', 5, 6);
    state = { ...sWithNerullAltar, globalTurn: 1000 };

    // Wound player and set favor to 'favored' (35)
    const fighter = getComponent(state, playerId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, playerId, { ...fighter, hp: 5, maxHp: 30 });
    state = addComponent(state, playerId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'pelor',
      favorScore: 35,
      taboosViolated: [],
      penanceDebt: 0
    });

    // Pray at Pelor altar -> favoredAid heals HP and applies 'divine_blessing' status, stamps lastPrayerInterventionTurn
    const pray1 = prayAtAltarOrShrine(state, playerId, pelorAltarId);
    expect(pray1.intervened).toBe(true);
    state = pray1.state;
    expect((getComponent(state, playerId, ComponentType.Fighter) as FighterComponent).hp).toBeGreaterThan(5);
    const statuses = getComponent(state, playerId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
    expect(statuses?.activeEffects.some((e) => e.effectId === 'divine_blessing')).toBe(true);
    expect((getComponent(state, playerId, ComponentType.Religion) as ReligionComponent).lastPrayerInterventionTurn).toBe(
      1000
    );

    // Immediate second prayer on next turn is gated by cooldown
    state = { ...state, globalTurn: 1005 };
    const pray2 = prayAtAltarOrShrine(state, playerId, pelorAltarId);
    expect(pray2.intervened).toBe(false);
    state = pray2.state;

    // Rival altar takeover: offer at Nerull's altar while devout follower of Pelor converts Nerull's altar to Pelor!
    const { state: sWithSunItem, itemEntityId: sunItem } = giveCustomItemToActor(state, playerId, 'sun_relic', [
      'sun',
      'healing'
    ]);
    state = sWithSunItem;
    const convertRes = offerAtAltarOrShrine(state, playerId, nerullAltarId, sunItem);
    expect(convertRes.convertedAltar).toBe(true);
    state = convertRes.state;
    const convertedInteractable = getComponent(state, nerullAltarId, ComponentType.Interactable);
    expect(convertedInteractable?.tags).toContain('deity:pelor');
    expect(convertedInteractable?.tags).not.toContain('deity:nerull');
    const relAfterConvert = getComponent(state, playerId, ComponentType.Religion) as ReligionComponent;
    expect(relAfterConvert.wrathUntilTurnByDeity?.nerull).toBeGreaterThan(1005);

    // Allied switch: switching patron from Pelor to allied Heironeous transfers cleanly without apostasy wrath
    const alliedSwitchRes = adoptOrSwitchPatronDeity(state, playerId, 'heironeous');
    expect(alliedSwitchRes.switched).toBe(true);
    expect(alliedSwitchRes.wasApostasy).toBe(false);
    expect(alliedSwitchRes.apostasyFromDeityId).toBeUndefined();
    state = alliedSwitchRes.state;
    const relAfterAllied = getComponent(state, playerId, ComponentType.Religion) as ReligionComponent;
    expect(relAfterAllied.deityOrPatronId).toBe('heironeous');
    expect(relAfterAllied.favorScore).toBe(0);
    expect(relAfterAllied.formerDeityIds).toContain('pelor');
    expect(relAfterAllied.wrathUntilTurnByDeity?.pelor).toBeUndefined();
    expect(isInvariantTrackActive(state, playerId, 'cleric_patron_grace')).toBe(true);

    // Apostasy: switching patron from Heironeous to rival Hextor triggers Heironeous's apostasyWrath & breaks incompatible Cleric grace
    const apostasySwitchRes = adoptOrSwitchPatronDeity(state, playerId, 'hextor');
    expect(apostasySwitchRes.switched).toBe(true);
    expect(apostasySwitchRes.wasApostasy).toBe(true);
    expect(apostasySwitchRes.apostasyFromDeityId).toBe('heironeous');
    state = apostasySwitchRes.state;
    const relAfterApostasy = getComponent(state, playerId, ComponentType.Religion) as ReligionComponent;
    expect(relAfterApostasy.deityOrPatronId).toBe('hextor');
    expect(relAfterApostasy.favorScore).toBe(0);
    expect(relAfterApostasy.formerDeityIds).toContain('heironeous');
    expect(relAfterApostasy.wrathUntilTurnByDeity?.heironeous).toBeGreaterThan(1005);
    expect(isInvariantTrackActive(state, playerId, 'cleric_patron_grace')).toBe(false);
  });

  test('Indirect opinion hook projects clergy/devout patron tagAffinities & tabooTags onto target social tags in computeDirectedOpinion', () => {
    let { state, playerId } = buildLiveDnD35eState();

    // Spawn a Cleric of Pelor NPC observer
    let [s1, clericNpcId] = createEntity(state);
    s1 = addComponent(s1, clericNpcId, {
      type: ComponentType.Position,
      x: 7,
      y: 5,
      z: 0
    });
    s1 = addComponent(s1, clericNpcId, {
      type: ComponentType.Identity,
      name: 'Brother Lucian',
      role: 'priest',
      mannerisms: []
    });
    s1 = addComponent(s1, clericNpcId, {
      type: ComponentType.Tags,
      tags: ['role:priest', 'clergy']
    });
    s1 = upsertActorReligion(s1, clericNpcId, 'pelor');
    s1 = addComponent(s1, clericNpcId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'pelor',
      favorScore: 45,
      taboosViolated: [],
      penanceDebt: 0
    });
    state = s1;

    // 1. Player worships Heironeous (allied with Pelor: 'deity:heironeous': +35)
    state = upsertActorReligion(state, playerId, 'heironeous');
    const opinionTowardAlly = computeDirectedOpinion(state, clericNpcId, playerId);
    expect(opinionTowardAlly.breakdown.some((b) => b.sourceId.includes('deity_affinity') && b.value > 0)).toBe(true);

    // 2. Player worships Nerull (rival/enemy for Pelor: 'deity:nerull': -100)
    state = addComponent(state, playerId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'nerull',
      favorScore: 10,
      taboosViolated: [],
      penanceDebt: 0
    });
    const opinionTowardRival = computeDirectedOpinion(state, clericNpcId, playerId);
    expect(opinionTowardRival.total).toBeLessThan(opinionTowardAlly.total);
    expect(
      opinionTowardRival.breakdown.some(
        (b) => (b.sourceId.includes('deity_affinity') || b.sourceId.includes('deity_taboo')) && b.value < 0
      )
    ).toBe(true);
  });
});
