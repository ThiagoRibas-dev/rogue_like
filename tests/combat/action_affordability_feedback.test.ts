import { describe, expect, test } from 'bun:test';
import * as ROT from 'rot-js';
import { buildItemAbilityEffectId, buildPoolEffectId } from '../../src/constants/protocol_keys.constants.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { addComponent, createEntity, getComponent, removeEntity } from '../../src/core/ecs/ecs_core.ts';
import { applyIntentWithCost } from '../../src/core/loop/intent_cost_resolver.ts';
import { getTileIdAt, setTileIdAt } from '../../src/map/map_accessor.ts';
import { buildViewportSnapshot } from '../../src/rendering/viewport_snapshot.ts';
import {
  applyCharacterCreationToPlayer,
  type CharacterCreationDraft
} from '../../src/rulesets/dnd35e/character_builder.ts';
import { onDnD35eActorTurnStart } from '../../src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts';
import { executeDnD35eManeuverInitiation } from '../../src/rulesets/dnd35e/combat/maneuver_resolver.ts';
import { executeDnD35eSpellCast } from '../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { reportActorActionBlocked } from '../../src/systems/feedback.system.ts';
import { buildAnatomyEquipmentSlots, grantItemToActorInventory } from '../../src/systems/inventory.system.ts';
import {
  ComponentType,
  type ResourcePoolComponent,
  type StructuralComponent
} from '../../src/types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../src/types/game-state.types.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const baseCampaign = loadCampaignFromDisk('dnd35e-crypt');

const CLERIC_DRAFT: CharacterCreationDraft = {
  characterName: 'Phase 52 Cleric',
  raceId: 'human',
  classId: 'cleric',
  alignment: 'LG',
  abilityMethod: 'point_buy',
  pointBuyBudget: 32,
  baseAbilityScores: { str: 14, dex: 12, con: 14, int: 10, wis: 16, cha: 14 },
  selectedAcfs: [],
  domains: ['sun', 'healing'],
  prohibitedSchools: [],
  skillRanks: { concentration: 4, spellcraft: 4 },
  selectedFeats: ['combat_casting', 'extra_turning'],
  knownSpells: [],
  equipmentMode: 'custom',
  customEquipmentItems: ['mace_heavy']
};

const CRUSADER_DRAFT: CharacterCreationDraft = {
  characterName: 'Phase 52 Crusader',
  raceId: 'human',
  classId: 'crusader',
  alignment: 'LG',
  abilityMethod: 'point_buy',
  pointBuyBudget: 32,
  baseAbilityScores: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 14 },
  selectedAcfs: [],
  domains: [],
  prohibitedSchools: [],
  skillRanks: { concentration: 4, diplomacy: 4 },
  selectedFeats: ['power_attack', 'weapon_focus:longsword'],
  knownSpells: [],
  equipmentMode: 'custom',
  customEquipmentItems: ['longsword']
};

function createLivePlayerActor(
  stateIn: GameState,
  draft: CharacterCreationDraft,
  pos: { readonly x: number; readonly y: number } = { x: 2, y: 2 }
): { readonly state: GameState; readonly entityId: EntityId } {
  let state: GameState = { ...stateIn, engineMode: EngineMode.TurnBased };
  const origPlayer = state.entities.find((e) => getComponent(state, e, ComponentType.Player) !== undefined);
  const origPos = origPlayer ? getComponent(state, origPlayer, ComponentType.Position) : undefined;
  const walkableTileId =
    (origPos ? getTileIdAt(state.map, origPos.x, origPos.y, origPos.z ?? 0) : undefined) ?? 'floor';
  // Carve walkable floor tiles in a 3x3 neighborhood around pos and clear any entities spawned there
  let nextMap = state.map;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      nextMap = setTileIdAt(nextMap, pos.x + dx, pos.y + dy, walkableTileId, 0);
    }
  }
  state = { ...state, map: nextMap };

  for (const eId of [...state.entities]) {
    const p = getComponent(state, eId, ComponentType.Position);
    if (
      getComponent(state, eId, ComponentType.Player) !== undefined ||
      (p && Math.abs(p.x - pos.x) <= 1 && Math.abs(p.y - pos.y) <= 1)
    ) {
      state = removeEntity(state, eId);
    }
  }
  const [s1, entityId] = createEntity(state);
  state = s1;
  state = addComponent(state, entityId, { type: ComponentType.Player });
  state = addComponent(state, entityId, { type: ComponentType.Actor, speed: 100 });
  state = addComponent(state, entityId, {
    type: ComponentType.Identity,
    name: draft.characterName,
    mannerisms: []
  });
  state = addComponent(state, entityId, {
    type: ComponentType.Name,
    name: draft.characterName,
    description: 'Phase 52 live test actor'
  });
  state = addComponent(state, entityId, { type: ComponentType.Position, x: pos.x, y: pos.y, z: 0 });
  state = addComponent(state, entityId, {
    type: ComponentType.Faction,
    factionId: 'player'
  });
  state = addComponent(state, entityId, {
    type: ComponentType.Fighter,
    hp: 12,
    maxHp: 12,
    attack: 1,
    defense: 10,
    level: 1,
    xp: 0,
    xpGiven: 0
  });
  state = addComponent(state, entityId, { type: ComponentType.Inventory, items: [], baseCapacity: 30 });
  state = addComponent(state, entityId, {
    type: ComponentType.Equipment,
    slots: buildAnatomyEquipmentSlots('humanoid_biped')
  });
  state = addComponent(state, entityId, { type: ComponentType.StatusEffects, activeEffects: [] });
  state = applyCharacterCreationToPlayer(state, entityId, draft);
  state = onDnD35eActorTurnStart(state, entityId);
  return { state, entityId };
}

describe('Phase 52 Milestone 200: Resource-Exhaustion & Blocked-Action Sprite Feedback + Pre-Action Affordability SPOC', () => {
  test('1. Pre-action affordability SPOC rejects unaffordable PickUp/EquipItem with "No Move Action" head-text, preserves Swift budget, and consumes zero ROT.RNG state', () => {
    let { state, entityId } = createLivePlayerActor(buildGameState(baseCampaign), CLERIC_DRAFT);

    // Spawn a ground item at the player's square
    const [sItem, groundItemId] = createEntity(state);
    state = addComponent(sItem, groundItemId, { type: ComponentType.Position, x: 2, y: 2, z: 0 });
    state = addComponent(state, groundItemId, {
      type: ComponentType.Name,
      name: 'Silver Dagger',
      description: 'An alchemical silver dagger.'
    });
    state = addComponent(state, groundItemId, {
      type: ComponentType.Item,
      itemId: 'dagger',
      category: 'weapon'
    });

    // Exhaust Standard & Move actions while leaving 1 Swift action available
    const dnd = getDnD35EntityData(state, entityId);
    state = setDnD35EntityData(state, entityId, {
      ...dnd,
      actionBudget: {
        ...dnd.actionBudget!,
        standardRemaining: 0,
        moveRemaining: 0,
        swiftRemaining: 1,
        hasActedThisRound: true
      }
    });

    ROT.RNG.setSeed(987654);
    const rngStateBefore = ROT.RNG.getState();

    const pickUpRes = applyIntentWithCost(state, {
      type: IntentType.PickUp,
      entityId
    });

    const rngStateAfter = ROT.RNG.getState();
    expect(rngStateAfter).toEqual(rngStateBefore);
    expect(pickUpRes.success).toBe(false);
    expect(pickUpRes.energyCost).toBe(0);

    // Swift action must remain intact (no premature clearBudgetAndEndRound)
    const budgetAfter = getDnD35EntityData(pickUpRes.state, entityId).actionBudget!;
    expect(budgetAfter.swiftRemaining).toBe(1);

    // Above-actor floating text must be emitted
    const headEffect = pickUpRes.state.visualEffects.find((v) => v.anchor === 'above_actor');
    expect(headEffect).toBeDefined();
    expect(headEffect!.content).toBe('No Move Action');
    expect(headEffect!.x).toBe(2);
    expect(headEffect!.y).toBe(2);
  });

  test('2. Bump-attack when standardRemaining === 0 rejects with "No Standard Action" BEFORE triggering defender Abrupt Jaunt or damaging structural doors', () => {
    let { state, entityId: attackerId } = createLivePlayerActor(buildGameState(baseCampaign), CLERIC_DRAFT, {
      x: 2,
      y: 2
    });

    // Create an adjacent hostile Conjurer with Abrupt Jaunt at (3, 2)
    const [sDef, defenderId] = createEntity(state);
    state = addComponent(sDef, defenderId, { type: ComponentType.Actor, speed: 100 });
    state = addComponent(state, defenderId, {
      type: ComponentType.Name,
      name: 'Hostile Conjurer',
      description: 'An enemy wizard with Abrupt Jaunt.'
    });
    state = addComponent(state, defenderId, { type: ComponentType.Position, x: 3, y: 2, z: 0 });
    state = addComponent(state, defenderId, { type: ComponentType.Faction, factionId: 'monsters' });
    state = addComponent(state, defenderId, { type: ComponentType.Attitude, attitude: 'hostile' });
    state = addComponent(state, defenderId, {
      type: ComponentType.Fighter,
      hp: 20,
      maxHp: 20,
      attack: 2,
      defense: 12,
      level: 3,
      xp: 0,
      xpGiven: 100
    });
    state = addComponent(state, defenderId, {
      type: ComponentType.ResourcePool,
      pools: {
        abrupt_jaunt: {
          current: 3,
          max: 3,
          rechargeOn: 'rest'
        }
      }
    });
    const defDnd = getDnD35EntityData(state, defenderId);
    state = setDnD35EntityData(state, defenderId, {
      ...defDnd,
      activeClassFeatures: ['immediate_magic_abrupt_jaunt'],
      actionBudget: {
        standardRemaining: 1,
        moveRemaining: 1,
        swiftRemaining: 1,
        immediateUsedThisRound: false,
        aooRemaining: 1,
        aooMadeThisRound: 0,
        movementRemainingFt: 30,
        maxSpeedFt: 30,
        fiveFootStepAvailable: true,
        hasMovedThisRound: false,
        hasActedThisRound: false,
        isFlatFooted: false,
        canAttack: true,
        canMoveFurtherThisRound: true
      }
    });

    // Set attacker standardRemaining to 0 (Move still 1 so bump-move intent reaches resolveDnD35eMeleeAttack)
    const attDnd = getDnD35EntityData(state, attackerId);
    state = setDnD35EntityData(state, attackerId, {
      ...attDnd,
      actionBudget: {
        ...attDnd.actionBudget!,
        standardRemaining: 0,
        moveRemaining: 1
      }
    });

    const bumpRes = applyIntentWithCost(state, {
      type: IntentType.Move,
      entityId: attackerId,
      dx: 1,
      dy: 0
    });

    expect(bumpRes.success).toBe(false);
    // Defender's Abrupt Jaunt must NOT have been triggered or spent
    const defPools = getComponent(bumpRes.state, defenderId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(defPools.pools['abrupt_jaunt']!.current).toBe(3);
    expect(bumpRes.state.targetingMode?.active).not.toBe(true);

    // Above-actor head-text must report "No Standard Action"
    const headEffect = bumpRes.state.visualEffects.find((v) => v.anchor === 'above_actor');
    expect(headEffect).toBeDefined();
    expect(headEffect!.content).toBe('No Standard Action');

    // Also verify structural object at (2, 3) cannot be damaged when standardRemaining === 0
    const [sDoor, doorId] = createEntity(state);
    state = addComponent(sDoor, doorId, { type: ComponentType.Position, x: 2, y: 3, z: 0 });
    state = addComponent(state, doorId, {
      type: ComponentType.Name,
      name: 'Locked Oak Door',
      description: 'A sturdy wooden door.'
    });
    state = addComponent(state, doorId, {
      type: ComponentType.Tags,
      tags: ['solid']
    });
    state = addComponent(state, doorId, {
      type: ComponentType.Structural,
      materialId: 'wood',
      hardness: 0,
      hp: 15,
      maxHp: 15,
      breakDc: 18,
      isDoor: true,
      isOpen: false,
      jammed: true
    });

    const doorBumpBlocked = applyIntentWithCost(state, {
      type: IntentType.Move,
      entityId: attackerId,
      dx: 0,
      dy: 1
    });
    expect(doorBumpBlocked.success).toBe(false);
    const doorStructAfterBlocked = getComponent(
      doorBumpBlocked.state,
      doorId,
      ComponentType.Structural
    ) as StructuralComponent;
    expect(doorStructAfterBlocked.hp).toBe(15);
  });

  test('3. Pool ability exhaustion (Turn Undead 0/N), depleted item activation (Belt of Battle 0/3), and 0-charge wand zap emit above-actor head-text', () => {
    let { state, entityId } = createLivePlayerActor(buildGameState(baseCampaign), CLERIC_DRAFT);

    // 3a. Exhaust Turn Undead pool to 0 and invoke via applyIntentWithCost
    const poolComp = getComponent(state, entityId, ComponentType.ResourcePool) as ResourcePoolComponent;
    const maxTurnUses = poolComp.pools['turn_undead']?.max ?? 7;
    state = addComponent(state, entityId, {
      ...poolComp,
      pools: {
        ...poolComp.pools,
        turn_undead: {
          ...poolComp.pools['turn_undead']!,
          current: 0,
          max: maxTurnUses
        }
      }
    });

    const turnRes = applyIntentWithCost(state, {
      type: IntentType.UseAbility,
      entityId,
      effectId: buildPoolEffectId('turn_undead')
    });
    expect(turnRes.success).toBe(false);
    const turnHead = turnRes.state.visualEffects.find((v) => v.anchor === 'above_actor');
    expect(turnHead?.content).toBe(`0/${maxTurnUses} Uses`);

    // 3b. Grant Belt of Battle, equip it, set charges to 0, and activate item ability
    state = grantItemToActorInventory(state, entityId, 'belt_of_battle').state;
    const inv = getComponent(state, entityId, ComponentType.Inventory)!;
    const beltIndex = inv.items.findIndex((id) => {
      const itemComp = getComponent(state, id, ComponentType.Item);
      return itemComp?.itemId === 'belt_of_battle';
    });
    expect(beltIndex).toBeGreaterThanOrEqual(0);
    const beltEntityId = inv.items[beltIndex]!;

    const equipRes = applyIntentWithCost(state, {
      type: IntentType.EquipItem,
      entityId,
      itemIndex: beltIndex
    });
    expect(equipRes.success).toBe(true);
    state = equipRes.state;

    state = addComponent(state, beltEntityId, {
      type: ComponentType.ResourcePool,
      pools: {
        belt_of_battle_charges: {
          current: 0,
          max: 3,
          resetOnRest: true,
          label: 'Belt of Battle'
        }
      }
    });

    const beltActRes = applyIntentWithCost(state, {
      type: IntentType.UseAbility,
      entityId,
      effectId: buildItemAbilityEffectId(beltEntityId, 'belt_of_battle_move')
    });
    expect(beltActRes.success).toBe(false);
    const beltHead = beltActRes.state.visualEffects.find(
      (v) => v.anchor === 'above_actor' && v.content === '0/3 Charges'
    );
    expect(beltHead).toBeDefined();

    // 3c. Create a 0-charge wand in inventory and zap it via IntentType.Apply
    const [sWand, wandId] = createEntity(state);
    state = addComponent(sWand, wandId, {
      type: ComponentType.Name,
      name: 'Depleted Wand of Cure Light Wounds',
      description: 'An empty wand.'
    });
    state = addComponent(state, wandId, {
      type: ComponentType.Item,
      itemId: 'wand_of_cure_light_wounds',
      charges: 0
    });
    const latestInv = getComponent(state, entityId, ComponentType.Inventory)!;
    state = addComponent(state, entityId, {
      ...latestInv,
      items: [...latestInv.items, wandId]
    });

    // Reset standard action so wand zap passes pre-action affordability and checks wand charges
    const dnd = getDnD35EntityData(state, entityId);
    state = setDnD35EntityData(state, entityId, {
      ...dnd,
      actionBudget: {
        ...dnd.actionBudget!,
        standardRemaining: 1
      }
    });

    const zapRes = applyIntentWithCost(state, {
      type: IntentType.Apply,
      entityId,
      verb: 'zap',
      toolEntityId: wandId,
      target: { type: 'tile', x: 3, y: 2 }
    });
    expect(zapRes.success).toBe(false);
    const zapHead = zapRes.state.visualEffects.find(
      (v) => v.anchor === 'above_actor' && v.content === '0 Charges'
    );
    expect(zapHead).toBeDefined();
  });

  test('4. Ungranted Crusader maneuver initiation and exhausted spell slot emit "Not Granted" and "No Spell Slots" head-text', () => {
    // 4a. Crusader attempting a readied maneuver that is currently withheld (not in grantedCardIds)
    let { state: crusState, entityId: crusId } = createLivePlayerActor(
      buildGameState(baseCampaign),
      CRUSADER_DRAFT
    );
    const crusDnd = getDnD35EntityData(crusState, crusId);
    const readiedId = crusDnd.martialAdept?.readiedManeuverIds[0] ?? 'crusaders_strike';
    crusState = setDnD35EntityData(crusState, crusId, {
      ...crusDnd,
      martialAdept: {
        ...crusDnd.martialAdept!,
        readiedManeuverIds: [readiedId],
        grantedCardIds: [],
        withheldCardIds: [readiedId],
        expendedManeuverIds: []
      }
    });

    const manRes = executeDnD35eManeuverInitiation(crusState, crusId, readiedId);
    expect(manRes.success).toBe(false);
    const manHead = manRes.state.visualEffects.find((v) => v.anchor === 'above_actor');
    expect(manHead?.content).toBe('Not Granted');

    // 4b. Cleric attempting to cast a prepared spell after its slot is already expended
    let { state: clrState, entityId: clrId } = createLivePlayerActor(buildGameState(baseCampaign), CLERIC_DRAFT);
    const clrDnd = getDnD35EntityData(clrState, clrId);
    const clrBook = clrDnd.spellbooksByClass!['cleric']!;
    const expendedSlots = (clrBook.preparedSlots ?? []).map((s) => ({ ...s, expended: true }));
    clrState = setDnD35EntityData(clrState, clrId, {
      ...clrDnd,
      spellbooksByClass: {
        ...clrDnd.spellbooksByClass,
        cleric: {
          ...clrBook,
          preparedSlots: expendedSlots,
          spontaneousSlotsUsedByLevel: { '0': 99, '1': 99 }
        }
      }
    });

    const castRes = executeDnD35eSpellCast(
      clrState,
      clrId,
      { x: 2, y: 2, z: 0 },
      {
        classId: 'cleric',
        spellId: 'bless',
        spellLevel: 1
      }
    );
    expect(castRes.success).toBe(false);
    const castHead = castRes.state.visualEffects.find((v) => v.anchor === 'above_actor');
    expect(castHead?.content).toBe('No Spell Slots');
  });

  test('5. Multi-tile Footprint top-center anchoring, held-key dedupeKey replacement, and ViewportSnapshot DTO projection', () => {
    let { state, entityId } = createLivePlayerActor(buildGameState(baseCampaign), CLERIC_DRAFT, { x: 4, y: 5 });

    // Give actor a 2x2 Large Footprint on PositionComponent
    const posComp = getComponent(state, entityId, ComponentType.Position)!;
    state = addComponent(state, entityId, {
      ...posComp,
      footprintWidth: 2,
      footprintHeight: 2
    });

    state = reportActorActionBlocked(state, entityId, {
      headText: 'Blocked',
      logMessage: 'First bump into wall.',
      dedupeKey: `${entityId}:bump_blocked`
    });
    const aboveEffects1 = state.visualEffects.filter((v) => v.anchor === 'above_actor');
    expect(aboveEffects1.length).toBe(1);
    expect(aboveEffects1[0]!.x).toBe(4.5); // 4 + (2 - 1) / 2
    expect(aboveEffects1[0]!.y).toBe(5); // top row of footprint
    const firstId = aboveEffects1[0]!.id;

    // Emit again with the same dedupeKey -> replaces previous entry rather than stacking
    state = reportActorActionBlocked(state, entityId, {
      headText: 'Blocked',
      logMessage: 'Second bump into wall.',
      dedupeKey: `${entityId}:bump_blocked`
    });
    const aboveEffects2 = state.visualEffects.filter((v) => v.anchor === 'above_actor');
    expect(aboveEffects2.length).toBe(1);
    expect(aboveEffects2[0]!.id).not.toBe(firstId);

    // Verify ViewportSnapshot projects anchor: 'above_actor' onto VisualEffectDTO
    const snapshot = buildViewportSnapshot(state, 20, 15);
    const dto = snapshot.visualEffects.find((v) => v.anchor === 'above_actor');
    expect(dto).toBeDefined();
    expect(dto!.content).toBe('Blocked');
    expect(dto!.anchor).toBe('above_actor');
  });
});
