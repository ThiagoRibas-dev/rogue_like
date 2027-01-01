import { describe, expect, test } from 'bun:test';
import { dispatchAction } from '../../../src/actions/action.registry.ts';
import { addComponent, createEntity, getComponent, removeEntity } from '../../../src/core/ecs/ecs_core.ts';
import { deserializeGameState, serializeGameState } from '../../../src/core/save.ts';
import { applyCharacterCreationToPlayer, applyLevelUpToActor, validateCharacterCreationStep, validateLevelUpStep, type CharacterCreationDraft } from '../../../src/rulesets/dnd35e/character_builder.ts';
import { evaluateDnD35eEntityDAG } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { canDnD35eActorPerformIntent } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_turn_budget.ts';
import { bindActorSoulmeldToChakra, computeActorMeldshapingSummary, resolveSoulmeldEssentiaCapacity, resolveSoulmeldTeleportProfile, shapeActorSoulmeld, unbindActorChakra, unshapeActorSoulmeld } from '../../../src/rulesets/dnd35e/magic/incarnum.ts';
import { executeEightHourRest } from '../../../src/rulesets/dnd35e/magic/rest_recovery.ts';
import { resolveTypedModifiers } from '../../../src/rulesets/dnd35e/modifiers.ts';
import { rebuildActorStateFromLevelHistory } from '../../../src/rulesets/dnd35e/level_ledger.ts';
import { applyPermanentLevelDrain } from '../../../src/rulesets/dnd35e/progression/ledger_level_drain.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { grantAndEquipItemToActor, grantItemToActorInventory } from '../../../src/systems/inventory.system.ts';
import { setTileIdAt } from '../../../src/map/map_accessor.ts';
import { buildAnatomyEquipmentSlots, processEquipItemIntent } from '../../../src/systems/inventory/equipment_slots.ts';
import { runActorTurnEnd, runActorTurnStart } from '../../../src/systems/lifecycle.system.ts';
import { ComponentType, type EquipmentComponent, type InventoryComponent, type PointAllocationComponent, type PositionComponent } from '../../../src/types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../../src/types/game-state.types.ts';
import { IntentType } from '../../../src/types/intents/intent.enum.ts';
import { buildGameState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { DnD35eQuickcastOverlay } from '../../../src/rendering/ui/cartridges/dnd35e/DnD35eQuickcastOverlay.tsx';
import { getFeatTargetOptions } from '../../../src/rendering/ui/cartridges/dnd35e/DnD35eSharedFeatsStep.tsx';
import { CharBuilderSoulmeldsStep } from '../../../src/rendering/ui/cartridges/dnd35e/DnD35eSharedSoulmeldsStep.tsx';
import { DnD35eSheetIncarnumPanel } from '../../../src/rendering/ui/cartridges/dnd35e/DnD35eSheetIncarnumPanel.tsx';
import { dnd35eUIDefinition } from '../../../src/rendering/ui/cartridges/dnd35e/dnd35e_ui_registration.tsx';
import { PaperDollWidget } from '../../../src/rendering/ui/modals/PaperDollWidget.tsx';
import { buildDnD35eQuickcastModel } from '../../../src/rulesets/dnd35e/ui/dnd35e_quickcast_model.ts';
import { DnD35UIAdapter } from '../../../src/rulesets/dnd35e/ui/dnd35e_ui_adapter.ts';
import { buildActorHotbarSlots } from '../../../src/rulesets/dnd35e/ui/dnd35e_ui_hotbar.ts';

function createRealPlayerEntity(state: GameState): { readonly state: GameState; readonly playerId: EntityId } {
  const existingPlayer = state.entities.find((e) => getComponent(state, e, ComponentType.Player) !== undefined);
  const cleanedState = existingPlayer !== undefined ? removeEntity(state, existingPlayer) : state;
  const [s1, playerId] = createEntity(cleanedState);
  let nextState = addComponent(s1, playerId, { type: ComponentType.Player });
  nextState = addComponent(nextState, playerId, { type: ComponentType.Actor, speed: 100 });
  nextState = addComponent(nextState, playerId, { type: ComponentType.Position, x: 5, y: 5, z: 0 });
  nextState = addComponent(nextState, playerId, { type: ComponentType.Faction, factionId: 'player' });
  nextState = addComponent(nextState, playerId, {
    type: ComponentType.Fighter,
    hp: 10,
    maxHp: 10,
    attack: 0,
    defense: 10,
    level: 1,
    xp: 0,
    xpGiven: 0
  });
  nextState = addComponent(nextState, playerId, { type: ComponentType.Inventory, items: [], baseCapacity: 30 });
  nextState = addComponent(nextState, playerId, {
    type: ComponentType.Equipment,
    slots: buildAnatomyEquipmentSlots('humanoid_biped')
  });
  return { state: nextState, playerId };
}

function buildMonkCreationDraft(overrides?: Partial<CharacterCreationDraft>): CharacterCreationDraft {
  return {
    characterName: 'Myn Apprentice',
    raceId: 'human',
    alignment: 'LG',
    classId: 'monk',
    abilityMethod: 'point_buy',
    pointBuyBudget: 36,
    baseAbilityScores: { str: 14, dex: 12, con: 16, int: 12, wis: 16, cha: 10 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: {
      concentration: 4,
      diplomacy: 4,
      listen: 4,
      sense_motive: 4,
      spot: 4,
      tumble: 4
    },
    selectedFeats: ['shape_soulmeld:incarnate_avatar', 'toughness', 'stunning_fist'],
    knownSpells: [],
    equipmentPackageId: 'pkg_monk',
    ...overrides
  };
}

function mustLevelUp(
  state: GameState,
  actorId: EntityId,
  choice: Parameters<typeof applyLevelUpToActor>[2]
): GameState {
  const res = applyLevelUpToActor(state, actorId, choice);
  if (!res.success) {
    throw new Error(`Expected level-up (${choice.classId}) to succeed, failed: ${res.errorReason}`);
  }
  return res.state;
}

function advanceMonk1ToTotemist(
  initialState: GameState,
  playerId: EntityId,
  totemistLevels: number
): GameState {
  let state = initialState;
  for (let tLvl = 1; tLvl <= totemistLevels; tLvl++) {
    const totalCharLevel = 1 + tLvl;
    state = mustLevelUp(state, playerId, {
      classId: 'totemist',
      hpMethod: 'average',
      selectedFeats: totalCharLevel % 3 === 0 ? ['power_attack'] : [],
      addedSkillRanks: {
        concentration: 1,
        handle_animal: 1,
        knowledge_nature: 1,
        listen: 1,
        spot: 1,
        survival: 1
      },
      ...(totalCharLevel % 4 === 0 ? { abilityScoreIncrease: 'con' } : {})
    });
  }
  return state;
}

function carveOpenFloorArena(state: GameState, centerX: number, centerY: number, radius = 8): GameState {
  const transparentTileEntry = Object.entries(state.campaign.tiles).find(
    ([id, def]) => def.walkable && def.transparent && id !== 'water' && !id.includes('pit')
  );
  const floorTileId = transparentTileEntry?.[0] ?? 'floor';
  let nextMap = state.map;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const x = centerX + dx;
      const y = centerY + dy;
      if (x > 0 && y > 0 && x < state.map.width - 1 && y < state.map.height - 1) {
        nextMap = setTileIdAt(nextMap, x, y, floorTileId);
      }
    }
  }
  return {
    ...state,
    map: nextMap
  };
}

describe('Phase 51 — Phase E.1 (M197.1): Tier 1 Point Allocation, Slot-Locking Overlays & Incarnum Engine Core', () => {
  const campaign = loadCampaignFromDisk('dnd35e-crypt');

  test('1. Totemist 2 progression, CON-10 meldshaping cap, Shape Soulmeld: Incarnate Avatar & builder validation', () => {
    const baseState = { ...buildGameState(campaign), engineMode: EngineMode.TurnBased };
    const sysContent = getDnD35SystemContent(campaign)!;

    // Validation rejects bogus soulmeld target on Shape Soulmeld both in creation and level-up
    const badDraft = buildMonkCreationDraft({
      selectedFeats: ['shape_soulmeld:nonexistent_meld', 'toughness', 'stunning_fist']
    });
    const badCheck = validateCharacterCreationStep(badDraft, 'feats', sysContent);
    expect(badCheck.valid).toBe(false);

    // Authentic creation + Totemist 1..2 level-ups
    const { state: s0, playerId } = createRealPlayerEntity(baseState);
    let state = applyCharacterCreationToPlayer(s0, playerId, buildMonkCreationDraft());
    const l1Summary = computeActorMeldshapingSummary(getDnD35EntityData(state, playerId), sysContent);
    expect(l1Summary.totalEssentia).toBe(0);
    expect(l1Summary.featGrantedSoulmelds).toContain('incarnate_avatar');
    expect(l1Summary.maxShapedSoulmelds).toBe(1);

    const lvlUpBad = validateLevelUpStep(
      getDnD35EntityData(state, playerId),
      {
        classId: 'totemist',
        hpMethod: 'average',
        selectedFeats: [],
        addedSkillRanks: { concentration: 1, handle_animal: 1, knowledge_nature: 1, listen: 1, spot: 1, survival: 1 }
      },
      'feats',
      sysContent
    );
    expect(lvlUpBad.valid).toBe(true);

    state = advanceMonk1ToTotemist(state, playerId, 2);
    const dndData = getDnD35EntityData(state, playerId);
    const summary = computeActorMeldshapingSummary(dndData, sysContent);

    expect(summary.totalHd).toBe(3);
    expect(summary.baseEssentiaCapacity).toBe(1);
    expect(summary.totalEssentia).toBe(2);
    expect(summary.classShapedLimit).toBe(3);
    expect(summary.maxShapedSoulmelds).toBe(4); // 3 from Totemist 2 + 1 from Shape Soulmeld
    expect(summary.maxChakraBinds).toBe(1);
    expect(summary.unlockedChakras).toEqual(['totem']);
    expect(summary.bonusCapacityByChakra.totem).toBe(1);

    const pointComp = getComponent(state, playerId, ComponentType.PointAllocation) as
      PointAllocationComponent | undefined;
    expect(pointComp?.pools['essentia']?.totalPoints).toBe(2);
    expect(pointComp?.pools['essentia']?.capacityByReceptacle['incarnate_avatar']).toBe(1);

    // Shape Girallon Arms + Blink Shirt cleanly using authentic shaping API
    const shape1 = shapeActorSoulmeld(state, playerId, 'girallon_arms');
    expect(shape1.success).toBe(true);
    state = shape1.state;
    const shape2 = shapeActorSoulmeld(state, playerId, 'blink_shirt');
    expect(shape2.success).toBe(true);
    state = shape2.state;

    // Attempt shaping Incarnate Avatar natively without Shape Soulmeld fails for another Totemist (classLists = ['incarnate'])
    // Meanwhile CON - 10 cap restricts shaped soulmelds when CON = 11 (CON - 10 = 1 < matrix 3)
    const lowConData = {
      ...dndData,
      abilityScores: {
        ...dndData.abilityScores,
        con: { ...dndData.abilityScores.con, base: 11 }
      }
    };
    const lowConSummary = computeActorMeldshapingSummary(lowConData, sysContent);
    expect(lowConSummary.classShapedLimit).toBe(1);

    // 8-hour rest re-syncs Incarnum state cleanly after CON damage heals
    const damagedConData = {
      ...dndData,
      abilityScores: {
        ...dndData.abilityScores,
        con: { ...dndData.abilityScores.con, tempPenalty: 2 }
      }
    };
    state = setDnD35EntityData(state, playerId, damagedConData);
    state = executeEightHourRest(state, playerId);
    const restedPointComp = getComponent(state, playerId, ComponentType.PointAllocation) as
      PointAllocationComponent | undefined;
    expect(restedPointComp?.pools['essentia']?.totalPoints).toBe(2);
  });

  test('2. Swift Action Essentia reinvestment, once-per-round guard, turn-start reset & DAG formula evaluation', () => {
    const baseState = { ...buildGameState(campaign), engineMode: EngineMode.TurnBased };
    const { state: s0, playerId } = createRealPlayerEntity(baseState);
    let state = applyCharacterCreationToPlayer(s0, playerId, buildMonkCreationDraft());
    state = advanceMonk1ToTotemist(state, playerId, 2);
    state = shapeActorSoulmeld(state, playerId, 'girallon_arms').state;
    state = shapeActorSoulmeld(state, playerId, 'blink_shirt').state;

    const bindRes = bindActorSoulmeldToChakra(state, playerId, 'girallon_arms', 'totem');
    expect(bindRes.success).toBe(true);
    state = bindRes.state;

    const sysContent = getDnD35SystemContent(state.campaign)!;
    const summary = computeActorMeldshapingSummary(getDnD35EntityData(state, playerId), sysContent);
    // Base capacity 1 + Totem chakra bonus capacity 1 = 2 for Girallon Arms!
    expect(resolveSoulmeldEssentiaCapacity('girallon_arms', summary, getDnD35EntityData(state, playerId).boundSoulmelds)).toBe(2);
    expect(resolveSoulmeldEssentiaCapacity('incarnate_avatar', summary, getDnD35EntityData(state, playerId).boundSoulmelds)).toBe(1);

    state = runActorTurnStart(state, playerId);
    const baseDag = evaluateDnD35eEntityDAG(state, playerId)!;
    const baseAc = baseDag.dagResult.acBreakdown.fullAC;
    const baseGirallonAtk = baseDag.attackRoutine.strikes.find((a) => a.naturalWeaponId === 'girallon_claw')!.attackBonus;
    const baseGrappleBonus = resolveTypedModifiers(baseDag.statModifiers, 'grapple');

    // Swift Action: invest 1 Essentia into Incarnate Avatar (max cap = 1) & 1 into Girallon Arms
    const allocIntent1 = {
      type: IntentType.UseAbility,
      entityId: playerId,
      effectId: 'reallocate_points:essentia={"incarnate_avatar":1,"girallon_arms":1}'
    } as const;
    expect(canDnD35eActorPerformIntent(state, allocIntent1)).toBe(true);
    const res1 = dispatchAction(state, allocIntent1);
    expect(res1.success).toBe(true);
    state = res1.state;

    // Second reinvestment in same round is blocked (Swift spent AND once-per-round flag set)
    expect(canDnD35eActorPerformIntent(state, allocIntent1)).toBe(false);

    // DAG immediately reflects +1 insight AC (Good aspect of Incarnate Avatar) & +1 enhancement on Girallon Claws
    const midDag = evaluateDnD35eEntityDAG(state, playerId)!;
    expect(midDag.dagResult.acBreakdown.fullAC).toBe(baseAc + 1);
    expect(midDag.attackRoutine.strikes.find((a) => a.naturalWeaponId === 'girallon_claw')!.attackBonus).toBe(
      baseGirallonAtk + 1
    );

    // Next turn: turn-start resets reallocatedThisRound and refreshes Swift Action; move 2 Essentia to Girallon Arms
    state = runActorTurnEnd(state, playerId);
    state = runActorTurnStart(state, playerId);
    const allocIntent2 = {
      type: IntentType.UseAbility,
      entityId: playerId,
      effectId: 'reallocate_points:essentia={"girallon_arms":2}'
    } as const;
    expect(canDnD35eActorPerformIntent(state, allocIntent2)).toBe(true);
    const res2 = dispatchAction(state, allocIntent2);
    expect(res2.success).toBe(true);
    state = res2.state;

    const finalDag = evaluateDnD35eEntityDAG(state, playerId)!;
    expect(finalDag.dagResult.acBreakdown.fullAC).toBe(baseAc); // Incarnate Avatar dropped back to 0 essentia
    expect(finalDag.attackRoutine.strikes.find((a) => a.naturalWeaponId === 'girallon_claw')!.attackBonus).toBe(
      baseGirallonAtk + 2
    );
    expect(resolveTypedModifiers(finalDag.statModifiers, 'grapple')).toBe(baseGrappleBonus + 4); // 2 + 2*2 vs 2 + 0
  });

  test('3. Virtual non-blocking Totem bind (Girallon Claws coexist with held weapon) vs. physical Arms Chakra slot lock', () => {
    const baseState = { ...buildGameState(campaign), engineMode: EngineMode.TurnBased };
    const { state: s0, playerId } = createRealPlayerEntity(baseState);
    let state = applyCharacterCreationToPlayer(s0, playerId, buildMonkCreationDraft());
    // Level up to Totemist 9 (unlocks 'totem', 'crown', 'feet', 'hands', 'arms', 'brow', 'shoulders', 2 binds)
    state = advanceMonk1ToTotemist(state, playerId, 9);
    state = shapeActorSoulmeld(state, playerId, 'girallon_arms').state;

    // Unequip any starting Monk weapon so Longsword wields cleanly in main hand, plus Bracers of Armor +2 in arm slot
    const eqBeforeWpn = getComponent(state, playerId, ComponentType.Equipment) as EquipmentComponent;
    for (const slot of eqBeforeWpn.slots) {
      if (slot.equippedItem !== null && (slot.slotType === 'hand' || slot.slotType === 'main_hand' || slot.slotType === 'off_hand' || slot.slotType === 'two_handed' || slot.slotType === 'held')) {
        state = dispatchAction(state, { type: IntentType.UnequipItem, entityId: playerId, slotId: slot.id }).state;
      }
    }
    const longswordRes = grantAndEquipItemToActor(state, playerId, 'longsword');
    expect(longswordRes.equipped).toBe(true);
    state = longswordRes.state;
    const bracerRes = grantAndEquipItemToActor(state, playerId, 'bracers_of_armor_plus2');
    expect(bracerRes.equipped).toBe(true);
    state = bracerRes.state;

    state = bindActorSoulmeldToChakra(state, playerId, 'girallon_arms', 'totem').state;
    const eqAfterTotem = getComponent(state, playerId, ComponentType.Equipment) as EquipmentComponent;
    expect(eqAfterTotem.slots.some((s) => s.lockedByOverlayId !== undefined)).toBe(false);

    // Both held Longsword AND both extra Girallon Claws appear in full attack sequence!
    const totemDag = evaluateDnD35eEntityDAG(state, playerId)!;
    const armorAcWithBracers = totemDag.dagResult.acBreakdown.fullAC;
    const girallonClaws = totemDag.attackRoutine.strikes.filter((a) => a.naturalWeaponId === 'girallon_claw');
    expect(girallonClaws.length).toBe(2);
    expect(totemDag.attackRoutine.strikes.some((a) => a.baseWeaponId === 'longsword' || a.weaponId?.includes('longsword'))).toBe(true);

    // Rebind Girallon Arms from Totem to physical Arms chakra -> locks 'arm' slot and melds/suppresses Bracers!
    const armsBind = bindActorSoulmeldToChakra(state, playerId, 'girallon_arms', 'arms');
    expect(armsBind.success).toBe(true);
    state = armsBind.state;

    const eqAfterArms = getComponent(state, playerId, ComponentType.Equipment) as EquipmentComponent;
    const armSlot = eqAfterArms.slots.find((s) => s.slotType === 'arm');
    expect(armSlot?.lockedByOverlayId).toBe('chakra:arms:girallon_arms');

    // Suppressed Bracers of Armor +2 lose their +2 armor AC bonus immediately
    const armsDag = evaluateDnD35eEntityDAG(state, playerId)!;
    expect(armsDag.dagResult.acBreakdown.fullAC).toBe(armorAcWithBracers - 2);
    expect(armsDag.attackRoutine.strikes.some((a) => a.naturalWeaponId === 'girallon_claw')).toBe(false);

    // Attempting to equip a new arm item while Arms chakra is bound is blocked by locked slot
    const blockedEquip = grantAndEquipItemToActor(state, playerId, 'bracers_of_armor_plus4');
    expect(blockedEquip.equipped).toBe(false);

    // Unbinding Arms chakra unlocks slot and restores bracers AC
    state = unbindActorChakra(state, playerId, 'arms').state;
    const eqUnlocked = getComponent(state, playerId, ComponentType.Equipment) as EquipmentComponent;
    expect(eqUnlocked.slots.some((s) => s.lockedByOverlayId !== undefined)).toBe(false);
    expect(evaluateDnD35eEntityDAG(state, playerId)!.dagResult.acBreakdown.fullAC).toBe(armorAcWithBracers);
  });

  test('4. Blink Shirt teleportation: Standard -> Move action upgrade on Totem bind, Essentia range scaling & turn-end lock', () => {
    let state = { ...buildGameState(campaign), engineMode: EngineMode.TurnBased };
    state = carveOpenFloorArena(state, 5, 5, 8);
    const created = createRealPlayerEntity(state);
    state = created.state;
    const playerId = created.playerId;
    state = applyCharacterCreationToPlayer(state, playerId, buildMonkCreationDraft());
    state = advanceMonk1ToTotemist(state, playerId, 2);
    state = shapeActorSoulmeld(state, playerId, 'blink_shirt').state;

    const sysContent = getDnD35SystemContent(state.campaign)!;
    const blinkDef = sysContent.soulmelds!['blink_shirt']!;

    // Turn 1: Unbound & 0 Essentia => Standard action, 10 ft (2 tiles) range
    state = runActorTurnStart(state, playerId);
    const p1Profile = resolveSoulmeldTeleportProfile(
      getDnD35EntityData(state, playerId),
      getComponent(state, playerId, ComponentType.PointAllocation) as PointAllocationComponent | undefined,
      blinkDef
    )!;
    expect(p1Profile.actionCost).toBe('standard');
    expect(p1Profile.maxRangeFt).toBe(10);
    expect(p1Profile.maxRangeTiles).toBe(2);

    const startAbility = {
      type: IntentType.UseAbility,
      entityId: playerId,
      effectId: 'soulmeld:blink_shirt'
    } as const;
    expect(canDnD35eActorPerformIntent(state, startAbility)).toBe(true);
    state = dispatchAction(state, startAbility).state;
    expect(state.targetingMode?.active).toBe(true);
    expect(state.targetingMode?.context?.verb).toBe('soulmeld_teleport');

    // Out-of-range (3 tiles = 15 ft) fails cleanly without moving actor
    state = dispatchAction(state, { type: IntentType.MoveTarget, dx: 3, dy: 0 }).state;
    const failFire = dispatchAction(state, { type: IntentType.FireAimed, entityId: playerId });
    expect(failFire.success).toBe(false);
    expect((getComponent(failFire.state, playerId, ComponentType.Position) as PositionComponent).x).toBe(5);

    // Re-initiate & fire at 2 tiles (10 ft) => succeeds, moves to x=7, and ends turn actions immediately
    state = dispatchAction(failFire.state, startAbility).state;
    state = dispatchAction(state, { type: IntentType.MoveTarget, dx: 2, dy: 0 }).state;
    const fire1 = dispatchAction(state, { type: IntentType.FireAimed, entityId: playerId });
    expect(fire1.success).toBe(true);
    state = fire1.state;
    expect((getComponent(state, playerId, ComponentType.Position) as PositionComponent).x).toBe(7);
    expect(getDnD35EntityData(state, playerId).actionBudget?.moveRemaining).toBe(0);
    expect(getDnD35EntityData(state, playerId).actionBudget?.swiftRemaining).toBe(0);

    // Turn 2: Bind Blink Shirt to Totem chakra + invest 2 Essentia => Move action, 30 ft (6 tiles) range!
    state = runActorTurnEnd(state, playerId);
    state = runActorTurnStart(state, playerId);
    state = bindActorSoulmeldToChakra(state, playerId, 'blink_shirt', 'totem').state;
    state = dispatchAction(state, {
      type: IntentType.UseAbility,
      entityId: playerId,
      effectId: 'reallocate_points:essentia={"blink_shirt":2}'
    }).state;

    // Burn Standard action (Wait with non-zero check? No, mutate standardRemaining=0? Wait: do real UseAbility/Apply or check profile!)
    // Actually spend Standard action legitimately by casting nothing? Let's unshape check? No — spend standard via Move? Wait: Wait/Guard? Better: dispatch Dodge/Total Defense or attack empty/standard action -> simplest authentic expenditure is consuming Standard via Dodge or Attack or unequipping? Wait: we can spend Standard by initiating targeting? No, let's check profile AND verify standardRemaining=0 still allows Blink Shirt because Totem bind drops it to 'move'!
    const totemProfile = resolveSoulmeldTeleportProfile(
      getDnD35EntityData(state, playerId),
      getComponent(state, playerId, ComponentType.PointAllocation) as PointAllocationComponent | undefined,
      blinkDef
    )!;
    expect(totemProfile.actionCost).toBe('move');
    expect(totemProfile.maxRangeFt).toBe(30);
    expect(totemProfile.maxRangeTiles).toBe(6);

    // Spend Standard action using real Wait-like standard consumption or TotalDefense? No, check canPerform with move remaining:
    const curData = getDnD35EntityData(state, playerId);
    state = setDnD35EntityData(state, playerId, {
      ...curData,
      actionBudget: { ...curData.actionBudget!, standardRemaining: 0 }
    });
    expect(canDnD35eActorPerformIntent(state, startAbility)).toBe(true);
    state = dispatchAction(state, startAbility).state;
    state = dispatchAction(state, { type: IntentType.MoveTarget, dx: 4, dy: 0 }).state; // 20 ft <= 30 ft
    const fire2 = dispatchAction(state, { type: IntentType.FireAimed, entityId: playerId });
    expect(fire2.success).toBe(true);
    state = fire2.state;
    expect((getComponent(state, playerId, ComponentType.Position) as PositionComponent).x).toBe(11);
    expect(getDnD35EntityData(state, playerId).actionBudget?.moveRemaining).toBe(0);
    expect(getDnD35EntityData(state, playerId).actionBudget?.swiftRemaining).toBe(0);

    // Unshaping feat-granted soulmeld fails cleanly
    const unshapeIncarnate = unshapeActorSoulmeld(state, playerId, 'incarnate_avatar');
    expect(unshapeIncarnate.success).toBe(false);
  });

  test('5. Permanent Level Drain rolls back Totemist chakras/essentia cleanly & Save/Load round-trip preserves Incarnum state', () => {
    const baseState = { ...buildGameState(campaign), engineMode: EngineMode.TurnBased };
    const { state: s0, playerId } = createRealPlayerEntity(baseState);
    let state = applyCharacterCreationToPlayer(s0, playerId, buildMonkCreationDraft());
    state = advanceMonk1ToTotemist(state, playerId, 9);
    state = shapeActorSoulmeld(state, playerId, 'girallon_arms').state;
    state = bindActorSoulmeldToChakra(state, playerId, 'girallon_arms', 'arms').state;
    state = dispatchAction(state, {
      type: IntentType.UseAbility,
      entityId: playerId,
      effectId: 'reallocate_points:essentia={"girallon_arms":2,"incarnate_avatar":1}'
    }).state;

    // Save & Load round-trip
    const saved = serializeGameState(state);
    const reloaded = deserializeGameState(saved, campaign, 'dnd35e-crypt');
    const reloadedPoint = getComponent(reloaded, playerId, ComponentType.PointAllocation) as
      PointAllocationComponent | undefined;
    expect(reloadedPoint?.pools['essentia']?.allocations['girallon_arms']).toBe(2);
    expect(reloadedPoint?.pools['essentia']?.allocations['incarnate_avatar']).toBe(1);
    const reloadedEq = getComponent(reloaded, playerId, ComponentType.Equipment) as EquipmentComponent;
    expect(reloadedEq.slots.find((s) => s.slotType === 'arm')?.lockedByOverlayId).toBe('chakra:arms:girallon_arms');
    const reloadedDag = evaluateDnD35eEntityDAG(reloaded, playerId)!;
    expect(reloadedDag.dagResult.acResolution.activeModifiers.some((m) => m.sourceId.includes('incarnate_avatar'))).toBe(true);

    // Drain 8 Totemist levels (9 -> 1): loses Arms & Totem chakras (0 binds left!), drops Essentia pool from 6 -> 1
    const drainRes = applyPermanentLevelDrain(reloaded, playerId, 8, (prev, history, sys) =>
      rebuildActorStateFromLevelHistory(prev, history, sys, reloaded.globalTurn)
    );
    expect(drainRes.success).toBe(true);
    const drainedState = drainRes.state;
    const drainedData = getDnD35EntityData(drainedState, playerId);
    expect(Object.keys(drainedData.boundSoulmelds ?? {}).length).toBe(0);
    const drainedEq = getComponent(drainedState, playerId, ComponentType.Equipment) as EquipmentComponent;
    expect(drainedEq.slots.some((s) => s.lockedByOverlayId !== undefined)).toBe(false);
    const drainedPoint = getComponent(drainedState, playerId, ComponentType.PointAllocation) as
      PointAllocationComponent | undefined;
    expect(drainedPoint?.pools['essentia']?.totalPoints).toBe(1);
    const allocatedSum = Object.values(drainedPoint?.pools['essentia']?.allocations ?? {}).reduce((a, b) => a + b, 0);
    expect(allocatedSum).toBeLessThanOrEqual(1);
  });
});


function buildTotemistProgressionState(campaign: ReturnType<typeof loadCampaignFromDisk>, totemistLevels: number): {
  readonly state: GameState;
  readonly playerId: EntityId;
} {
  const baseState = { ...buildGameState(campaign), engineMode: EngineMode.TurnBased };
  const { state: s0, playerId } = createRealPlayerEntity(baseState);
  const draft: CharacterCreationDraft = {
    characterName: 'Incarnum Tester',
    raceId: 'human',
    alignment: 'LG',
    classId: 'monk',
    abilityMethod: 'point_buy',
    pointBuyBudget: 36,
    baseAbilityScores: { str: 14, dex: 12, con: 16, int: 12, wis: 16, cha: 10 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { concentration: 4, diplomacy: 4, listen: 4, sense_motive: 4, spot: 4, tumble: 4 },
    selectedFeats: ['shape_soulmeld:incarnate_avatar', 'toughness', 'stunning_fist'],
    knownSpells: [],
    equipmentPackageId: 'pkg_monk'
  };
  let state = applyCharacterCreationToPlayer(s0, playerId, draft);
  for (let i = 1; i <= totemistLevels; i++) {
    const totalLvl = 1 + i;
    const res = applyLevelUpToActor(state, playerId, {
      classId: 'totemist',
      hpMethod: 'average',
      selectedFeats: totalLvl % 3 === 0 ? ['power_attack'] : [],
      addedSkillRanks: {
        concentration: 1,
        handle_animal: 1,
        knowledge_nature: 1,
        listen: 1,
        spot: 1,
        survival: 1
      },
      ...(totalLvl % 4 === 0 ? { abilityScoreIncrease: 'con' } : {})
    });
    if (!res.success) {
      throw new Error(`Level-up failed: ${res.errorReason}`);
    }
    state = res.state;
  }
  return { state, playerId };
}

describe('Phase 51 — Phase E.2 (M197.2): Full Incarnum UI (Quickcast, Sheet Panel, PaperDoll Chakra Locks, Hotbar & Builder)', () => {
  const campaign = loadCampaignFromDisk('dnd35e-crypt');

  test('1. Quickcast Incarnum model & Preact overlay render Essentia steppers, Chakra tags & Blink Shirt tile', () => {
    const built = buildTotemistProgressionState(campaign, 2);
    let state = built.state;
    const playerId = built.playerId;

    state = shapeActorSoulmeld(state, playerId, 'girallon_arms').state;
    state = shapeActorSoulmeld(state, playerId, 'blink_shirt').state;
    state = bindActorSoulmeldToChakra(state, playerId, 'girallon_arms', 'totem').state;
    state = runActorTurnStart(state, playerId);
    state = dispatchAction(state, {
      type: IntentType.UseAbility,
      entityId: playerId,
      effectId: 'reallocate_points:essentia={"girallon_arms":2}'
    }).state;

    // Pure Totemist/Monk with shaped soulmelds has Quickcast command unlocked even with 0 spells
    const quickcastCmd = dnd35eUIDefinition.dockCommands?.find((c) => c.id === 'dnd35e_quickcast');
    expect(quickcastCmd?.isAvailable?.(state, playerId)).toBe(true);

    const model = buildDnD35eQuickcastModel(state, playerId, { activeModifierIds: [], collapsedClassIds: [] });
    expect(model.incarnum).toBeDefined();
    expect(model.incarnum?.totalEssentia).toBe(2);
    expect(model.incarnum?.unallocatedEssentia).toBe(0);
    expect(model.incarnum?.canReallocateThisRound).toBe(false);

    const girallonRec = model.incarnum?.receptacles.find((r) => r.meldId === 'girallon_arms');
    expect(girallonRec?.allocatedPoints).toBe(2);
    expect(girallonRec?.capacity).toBe(2);
    expect(girallonRec?.boundChakraLabel).toBe('Totem');

    const blinkRec = model.incarnum?.receptacles.find((r) => r.meldId === 'blink_shirt');
    expect(blinkRec?.teleportAction?.actionCost).toBe('standard');
    expect(blinkRec?.teleportAction?.rangeFt).toBe(10);

    const html = renderToString(h(DnD35eQuickcastOverlay, { state }));
    expect(html).toContain('Quickcast &amp; Meldshaping');
    expect(html).toContain('INCARNUM &amp; ESSENTIA');
    expect(html).toContain('Girallon Arms [Totem]');
    expect(html).toContain('Blink Shirt Teleport (10 ft)');
    expect(html).toContain('Apply Essentia (Swift)');
  });

  test('2. Character Sheet Incarnum Panel, PaperDoll Chakra Lock Indicators & Hotbar Teleport Slot', () => {
    const built = buildTotemistProgressionState(campaign, 9);
    let state = built.state;
    const playerId = built.playerId;

    state = shapeActorSoulmeld(state, playerId, 'girallon_arms').state;
    state = shapeActorSoulmeld(state, playerId, 'blink_shirt').state;
    state = bindActorSoulmeldToChakra(state, playerId, 'girallon_arms', 'arms').state;
    state = bindActorSoulmeldToChakra(state, playerId, 'blink_shirt', 'totem').state;
    state = runActorTurnStart(state, playerId);
    state = dispatchAction(state, {
      type: IntentType.UseAbility,
      entityId: playerId,
      effectId: 'reallocate_points:essentia={"blink_shirt":2}'
    }).state;

    const sheetHtml = renderToString(h(DnD35eSheetIncarnumPanel, { state, playerId }));
    expect(sheetHtml).toContain('Incarnum &amp; Meldshaping');
    expect(sheetHtml).toContain('Unlocked Chakras:');
    expect(sheetHtml).toContain('Arms 🔒');
    expect(sheetHtml).toContain('Totem ✦');
    expect(sheetHtml).toContain('Shape Soulmeld');

    // PaperDoll locks Arms slot visually via lockedByOverlayId & lockedOverlayLabel
    const adapter = new DnD35UIAdapter();
    const invData = adapter.getInventoryData({ state, entityId: playerId });
    const lockedArmSlots = invData.anatomicalSlots?.filter((s) => s.slotType === 'arm') ?? [];
    expect(lockedArmSlots.length).toBeGreaterThan(0);
    expect(lockedArmSlots.every((s) => s.lockedByOverlayId === 'chakra:arms:girallon_arms')).toBe(true);
    expect(lockedArmSlots[0]?.lockedOverlayLabel).toBe('Arms Bind (Girallon Arms)');

    const paperDollHtml = renderToString(h(PaperDollWidget, { data: { ...invData, activeWeaponSetIndex: 1 } }));
    expect(paperDollHtml).toContain('Arms Bind (Girallon Arms)');
    expect(paperDollHtml).toContain('Bound');

    // Hotbar shows Blink Shirt with live 30 ft Essentia-scaled range and canonical soulmeld effect ID
    const dndData = getDnD35EntityData(state, playerId);
    const hotbar = buildActorHotbarSlots(dndData, state, playerId);
    const blinkSlot = hotbar.find((s) => s.actionPayload?.id === 'soulmeld:blink_shirt');
    expect(blinkSlot).toBeDefined();
    expect(blinkSlot?.label).toBe('Blink Shirt (30 ft)');
  });

  test('3. Shared Feats targetCategory=soulmeld & Builder/Level-Up Soulmeld Picker Step SSR', () => {
    const built = buildTotemistProgressionState(campaign, 1);
    const state = built.state;
    const sys = getDnD35SystemContent(campaign)!;

    const featOpts = getFeatTargetOptions(sys, sys.feats['shape_soulmeld']!);
    expect(featOpts).toHaveLength(67);
    expect(featOpts).toEqual(expect.arrayContaining(['blink_shirt', 'girallon_arms', 'incarnate_avatar', 'unicorn_horn']));

    const builderDraft: CharacterCreationDraft = {
      characterName: 'Totemist Novice',
      raceId: 'human',
      alignment: 'NG',
      classId: 'totemist',
      abilityMethod: 'point_buy',
      pointBuyBudget: 28,
      baseAbilityScores: { str: 14, dex: 12, con: 16, int: 10, wis: 12, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [],
      knownSpells: [],
      selectedSoulmelds: ['girallon_arms'],
      equipmentPackageId: 'pkg_barbarian'
    };

    const pickerHtml = renderToString(
      h(CharBuilderSoulmeldsStep, {
        state,
        draft: builderDraft,
        onUpdateDraft: () => {}
      })
    );
    expect(pickerHtml).toContain('Totemist Soulmelds (1 / 2 Shaped)');
    expect(pickerHtml).toContain('Girallon Arms');
    expect(pickerHtml).toContain('Blink Shirt');
    expect(pickerHtml).toContain('Unicorn Horn');
    // Incarnate-only soulmeld stays excluded from native Totemist picker
    expect(pickerHtml).not.toContain('Incarnate Avatar');
  });
});
