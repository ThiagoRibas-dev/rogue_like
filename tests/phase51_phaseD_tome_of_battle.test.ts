import { describe, expect, test } from 'bun:test';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { addComponent, createEntity, getComponent, refreshResourcePools, removeEntity } from '../src/core/ecs.ts';
import { initRNG, rng } from '../src/core/rng.ts';
import { DnD35eSharedManeuversStep } from '../src/rendering/ui/cartridges/dnd35e/DnD35eSharedManeuversStep.tsx';
import { getFeatTargetOptions } from '../src/rendering/ui/cartridges/dnd35e/DnD35eSharedFeatsStep.tsx';
import { DnD35eSheetAttacksCol } from '../src/rendering/ui/cartridges/dnd35e/DnD35eSheetAttacksCol.tsx';
import { createRoundActionBudget } from '../src/rulesets/dnd35e/action_economy.ts';
import { evaluateDnD35eEntityDAG } from '../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { processDnD35eDamage } from '../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { onDnD35eActorTurnStart } from '../src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts';
import {
  applyCharacterCreationToPlayer,
  applyLevelUpToActor,
  buildCreationDraftPrerequisiteContext,
  validateCharacterCreationStep,
  validateLevelUpStep,
  type CharacterCreationDraft
} from '../src/rulesets/dnd35e/character_builder.ts';
import { resolveSavingThrow } from '../src/rulesets/dnd35e/combat/damage_vitality.ts';
import {
  computeActorInitiatorLevel,
  computeMaxLearnableManeuverLevel
} from '../src/rulesets/dnd35e/combat/initiator.ts';
import {
  applyDnD35eHealingToActor,
  executeDnD35eManeuverInitiation
} from '../src/rulesets/dnd35e/combat/maneuver_resolver.ts';
import { executeDnD35eResourcePoolAbility } from '../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import { resolveActorSavingThrow } from '../src/rulesets/dnd35e/combat/saving_throw_resolver.ts';
import { dnd35eRulesetContract } from '../src/rulesets/dnd35e/dnd35e_ruleset.ts';
import { rebuildActorStateFromLevelHistory } from '../src/rulesets/dnd35e/level_ledger.ts';
import { applyPermanentLevelDrain } from '../src/rulesets/dnd35e/progression/ledger_level_drain.ts';
import { executeEightHourRest } from '../src/rulesets/dnd35e/magic/rest_recovery.ts';
import { executeDnD35eSpellCast } from '../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { prepareSpellIntoSlot } from '../src/rulesets/dnd35e/magic/spellbook_actions.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import type { DnD35EntityData } from '../src/rulesets/dnd35e/types/dnd35e.types.ts';
import { DnD35UIAdapter } from '../src/rulesets/dnd35e/ui/dnd35e_ui_adapter.ts';
import { buildActorHotbarSlots, buildActorStanceModes } from '../src/rulesets/dnd35e/ui/dnd35e_ui_hotbar.ts';
import { applyItemEffect } from '../src/systems/effects.system.ts';
import { grantItemToActorInventory } from '../src/systems/inventory.system.ts';
import { buildAnatomyEquipmentSlots, processEquipItemIntent } from '../src/systems/inventory/equipment_slots.ts';
import { runActorTurnEnd, runActorTurnStart } from '../src/systems/lifecycle.system.ts';
import { toggleConsoleStanceGroup } from '../src/systems/stance.system.ts';
import {
  ComponentType,
  type DamageComponent,
  type DelayedDamageBufferComponent,
  type FighterComponent,
  type InventoryComponent,
  type PositionComponent,
  type ResourcePoolComponent,
  type StructuralComponent,
  type TacticalDeckComponent,
  type TacticalDoctrineComponent
} from '../src/types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../src/types/game-state.types.ts';
import { IntentType } from '../src/types/intents/intent.enum.ts';
import { buildGameState, loadCampaignFromDisk } from './helpers.ts';

function createRealPlayerEntity(state: GameState): { readonly state: GameState; readonly playerId: EntityId } {
  const existingPlayer = state.entities.find((e) => getComponent(state, e, ComponentType.Player) !== undefined);
  const existingPos =
    existingPlayer !== undefined
      ? (getComponent(state, existingPlayer, ComponentType.Position) as PositionComponent | undefined)
      : undefined;
  const cleanedState = existingPlayer !== undefined ? removeEntity(state, existingPlayer) : state;
  const [s1, playerId] = createEntity(cleanedState);
  let nextState = addComponent(s1, playerId, { type: ComponentType.Player });
  nextState = addComponent(nextState, playerId, { type: ComponentType.Actor, speed: 100 });
  nextState = addComponent(nextState, playerId, {
    type: ComponentType.Position,
    x: existingPos?.x ?? 2,
    y: existingPos?.y ?? 2,
    z: 0
  });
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

function giveAndEquipItem(
  state: GameState,
  actorId: EntityId,
  itemId: string
): { readonly state: GameState; readonly itemEntityId: EntityId } {
  const granted = grantItemToActorInventory(state, actorId, itemId, 1);
  const inv = getComponent(granted.state, actorId, ComponentType.Inventory) as InventoryComponent;
  const itemEntityId = inv.items[inv.items.length - 1]!;
  const itemIdx = inv.items.length - 1;
  const equipRes = processEquipItemIntent(granted.state, actorId, itemIdx);
  return { state: equipRes.state, itemEntityId };
}

function findOpenNeighborTile(
  state: GameState,
  origin: { readonly x: number; readonly y: number }
): { readonly x: number; readonly y: number } {
  for (const [dx, dy] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [2, 0],
    [0, 2]
  ] as const) {
    const cx = origin.x + dx;
    const cy = origin.y + dy;
    const tileId = state.map.tiles[cy]?.[cx];
    if (tileId && state.campaign.tiles[tileId]?.transparent) {
      return { x: cx, y: cy };
    }
  }
  return { x: origin.x, y: origin.y };
}

function spawnCombatActor(
  state: GameState,
  options: {
    readonly name: string;
    readonly x: number;
    readonly y: number;
    readonly factionId: string;
    readonly hp?: number;
    readonly maxHp?: number;
    readonly ac?: number;
    readonly dndData?: Partial<DnD35EntityData>;
  }
): { readonly state: GameState; readonly id: EntityId } {
  const [s1, id] = createEntity(state);
  let nextState = s1;
  const base = getDnD35EntityData(nextState, id);
  const merged: DnD35EntityData = { ...base, ...options.dndData };
  nextState = addComponent(nextState, id, { type: ComponentType.Actor, speed: 100 });
  nextState = addComponent(nextState, id, { type: ComponentType.Position, x: options.x, y: options.y, z: 0 });
  nextState = addComponent(nextState, id, { type: ComponentType.Identity, name: options.name, mannerisms: [] });
  nextState = addComponent(nextState, id, { type: ComponentType.Faction, factionId: options.factionId });
  nextState = addComponent(nextState, id, {
    type: ComponentType.Fighter,
    hp: options.hp ?? 120,
    maxHp: options.maxHp ?? options.hp ?? 120,
    attack: 10,
    defense: options.ac ?? 10,
    level: Math.max(1, merged.tracks.reduce((s, t) => s + t.levels, 0)),
    xp: 0,
    xpGiven: 0
  });
  nextState = setDnD35EntityData(nextState, id, merged);
  return { state: nextState, id };
}

function buildCrusaderLevel1Draft(overrides?: Partial<CharacterCreationDraft>): CharacterCreationDraft {
  return {
    characterName: 'Sir Gareth',
    raceId: 'human',
    alignment: 'LG',
    classId: 'crusader',
    abilityMethod: 'point_buy',
    pointBuyBudget: 32,
    baseAbilityScores: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 16 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { balance: 4, concentration: 4, diplomacy: 4, intimidate: 4 },
    selectedFeats: ['power_attack', 'extra_granted_maneuver'],
    knownSpells: [],
    equipmentPackageId: 'pkg_paladin',
    selectedManeuvers: ['douse_the_flames', 'crusaders_strike', 'vanguard_strike', 'stone_bones', 'leading_the_attack'],
    selectedStances: ['martial_spirit'],
    ...overrides
  };
}

function createLevel1Crusader(
  baseState: GameState,
  options?: { readonly withExtraGranted?: boolean }
): { readonly state: GameState; readonly playerId: EntityId } {
  const { state: s0, playerId } = createRealPlayerEntity(baseState);
  const feats = options?.withExtraGranted === false ? ['power_attack', 'toughness'] : ['power_attack', 'extra_granted_maneuver'];
  const state = applyCharacterCreationToPlayer(
    s0,
    playerId,
    buildCrusaderLevel1Draft({
      selectedFeats: feats
    })
  );
  return { state, playerId };
}

function advanceTurnsUntilManeuverGranted(
  state: GameState,
  actorId: EntityId,
  deckId: string,
  maneuverId: string
): GameState {
  let running = state;
  for (let i = 0; i < 12; i++) {
    const deck = (getComponent(running, actorId, ComponentType.TacticalDeck) as TacticalDeckComponent | undefined)
      ?.decks[deckId];
    if (deck?.grantedIds.includes(maneuverId)) {
      return runActorTurnStart(running, actorId);
    }
    running = runActorTurnStart(running, actorId);
    running = runActorTurnEnd(running, actorId);
  }
  return runActorTurnStart(running, actorId);
}

describe('Phase 51 — Phase D (M196): Tome of Battle Engine — Tactical Deck, Delayed Damage Buffer, IL, Crusader & Maneuvers', () => {
  const campaign = loadCampaignFromDisk('dnd35e-crypt');

  test('1. Multiclass Initiator Level (IL 7 & IL 10), Triel Maneuver/Feat Legality & Non-Adept Martial Study/Stance', () => {
    const baseState = { ...buildGameState(campaign), engineMode: EngineMode.TurnBased };
    const { state: s0, playerId } = createRealPlayerEntity(baseState);

    // Cleric 4 -> Ordained Champion 5 -> Knight of the Raven 4 (13 non-adept levels)
    let state = applyCharacterCreationToPlayer(s0, playerId, {
      characterName: 'Triel Fitheaben',
      raceId: 'human',
      alignment: 'NG',
      classId: 'cleric',
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 14, dex: 12, con: 14, int: 14, wis: 18, cha: 16 },
      selectedAcfs: ['cleric_lightbringer_1'],
      domains: ['war', 'healing'],
      prohibitedSchools: [],
      deityFavoredWeaponId: 'longsword',
      skillRanks: { knowledge_religion: 4, diplomacy: 4, concentration: 4, spot: 2 },
      selectedFeats: ['weapon_focus:longsword', 'toughness'],
      knownSpells: [],
      equipmentPackageId: 'pkg_cleric'
    });

    for (let l = 2; l <= 4; l++) {
      state = mustLevelUp(state, playerId, {
        classId: 'cleric',
        hpMethod: 'average',
        selectedFeats: l === 3 ? ['power_attack'] : [],
        addedSkillRanks: { knowledge_religion: 1, diplomacy: 1, spot: l === 2 ? 0 : 1 },
        ...(l === 4 ? { abilityScoreIncrease: 'wis' } : {})
      });
    }
    for (let oc = 1; oc <= 5; oc++) {
      const charLvl = 4 + oc;
      state = mustLevelUp(state, playerId, {
        classId: 'ordained_champion',
        hpMethod: 'average',
        selectedFeats: charLvl === 6 || charLvl === 9 ? ['toughness'] : [],
        addedSkillRanks: { concentration: 1 },
        ...(oc === 2 || oc === 3 || oc === 5 ? { advancedSpellcastingClassIds: ['cleric'] } : {}),
        ...(charLvl % 4 === 0 ? { abilityScoreIncrease: 'wis' } : {})
      });
    }
    const sys = getDnD35SystemContent(state.campaign)!;
    for (let k = 1; k <= 4; k++) {
      const charLvl = 9 + k;
      if (charLvl === 12) {
        const noDeckStep = validateLevelUpStep(
          getDnD35EntityData(state, playerId),
          {
            classId: 'knight_of_the_raven',
            hpMethod: 'average',
            selectedFeats: ['extra_granted_maneuver'],
            addedSkillRanks: { knowledge_religion: 1 },
            advancedSpellcastingClassIds: ['cleric'],
            abilityScoreIncrease: 'wis'
          },
          'feats',
          sys
        );
        expect(noDeckStep.valid).toBe(false);
        expect(noDeckStep.reason).toContain('Prerequisites not met');
      }
      state = mustLevelUp(state, playerId, {
        classId: 'knight_of_the_raven',
        hpMethod: 'average',
        selectedFeats: charLvl === 12 ? ['improved_initiative'] : [],
        addedSkillRanks: { knowledge_religion: 1 },
        ...(k >= 2 ? { advancedSpellcastingClassIds: ['cleric'] } : {}),
        ...(charLvl % 4 === 0 ? { abilityScoreIncrease: 'wis' } : {})
      });
    }

    // Reject missing White Raven prereq if we try learning White Raven Strike (L4) without Douse the Flames
    const badPrereq = applyLevelUpToActor(state, playerId, {
      classId: 'crusader',
      hpMethod: 'average',
      selectedFeats: [],
      addedSkillRanks: { intimidate: 1 },
      selectedStances: ['martial_spirit'],
      selectedManeuvers: ['mountain_hammer', 'white_raven_strike']
    });
    expect(badPrereq.success).toBe(false);
    expect(badPrereq.errorReason).toContain('Prerequisites not met');

    // Legal L14 Crusader 1 (IL = 1 + floor(13/2) = 7 -> max 4th-level maneuvers!)
    state = mustLevelUp(state, playerId, {
      classId: 'crusader',
      hpMethod: 'average',
      selectedFeats: [],
      addedSkillRanks: { intimidate: 1 },
      selectedStances: ['martial_spirit'],
      selectedManeuvers: [
        'douse_the_flames',
        'mountain_hammer',
        'revitalizing_strike',
        'white_raven_strike',
        'divine_surge'
      ]
    });

    const dnd14 = getDnD35EntityData(state, playerId);
    expect(computeActorInitiatorLevel(dnd14, sys)).toBe(7);
    expect(computeMaxLearnableManeuverLevel(7)).toBe(4);
    expect(dnd14.knownManeuvers).toHaveLength(5);
    expect(dnd14.knownStances).toContain('martial_spirit');

    // Level 15 (KotR 5, HD 15 feat): take Extra Granted Maneuver legally now that Crusader deck exists!
    state = mustLevelUp(state, playerId, {
      classId: 'knight_of_the_raven',
      hpMethod: 'average',
      selectedFeats: ['extra_granted_maneuver'],
      addedSkillRanks: { concentration: 1 },
      advancedSpellcastingClassIds: ['cleric']
    });
    const deckAfterExtra = getComponent(state, playerId, ComponentType.TacticalDeck) as TacticalDeckComponent;
    expect(deckAfterExtra.decks['crusader_maneuvers']?.initialGrantedCount).toBe(3);

    // Non-adept Fighter 1..3 taking Martial Study -> permanent class skill Diplomacy + 1/encounter standalone deck + Martial Stance
    const ftr = createRealPlayerEntity(baseState);
    let ftrState = applyCharacterCreationToPlayer(ftr.state, ftr.playerId, {
      characterName: 'NonAdept Soldier',
      raceId: 'human',
      alignment: 'LN',
      classId: 'fighter',
      abilityMethod: 'point_buy',
      pointBuyBudget: 25,
      baseAbilityScores: { str: 14, dex: 12, con: 12, int: 12, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { climb: 4 },
      selectedFeats: ['power_attack', 'cleave', 'martial_study:douse_the_flames'],
      knownSpells: [],
      equipmentPackageId: 'pkg_fighter'
    });
    const ftrDnd = getDnD35EntityData(ftrState, ftr.playerId);
    expect(ftrDnd.grantedClassSkills).toContain('diplomacy');
    const ftrDeck = getComponent(ftrState, ftr.playerId, ComponentType.TacticalDeck) as TacticalDeckComponent;
    expect(ftrDeck.decks['martial_study_standalone']?.refreshPolicy).toBe('encounter_once');
    expect(ftrDeck.decks['martial_study_standalone']?.grantedIds).toContain('douse_the_flames');

    // Fighter L2 Fighter bonus feat -> Martial Stance (Martial Spirit) valid because knows >= 1 Devoted Spirit? NO! Knows only White Raven!
    const badStanceRes = applyLevelUpToActor(ftrState, ftr.playerId, {
      classId: 'fighter',
      hpMethod: 'average',
      selectedFeats: ['martial_stance:martial_spirit'],
      addedSkillRanks: { diplomacy: 1 }
    });
    expect(badStanceRes.success).toBe(false);
    expect(badStanceRes.errorReason).toMatch(/devoted[\s_]?spirit/i);

    // Verify spending 1 rank on Diplomacy costs 1 skill point (NOT 2!) thanks to Martial Study permanent class-skill grant
    ftrState = mustLevelUp(ftrState, ftr.playerId, {
      classId: 'fighter',
      hpMethod: 'average',
      selectedFeats: ['improved_initiative'],
      addedSkillRanks: { diplomacy: 1, climb: 1, jump: 1, swim: 1 }
    });
    expect(getDnD35EntityData(ftrState, ftr.playerId).skillRanks['diplomacy']).toBe(1);
  });

  test('2. TacticalDeck Random-Draw Auto-Refresh Cycle, Live Hotbar Projection & Stance Toggle', () => {
    const baseState = { ...buildGameState(campaign), engineMode: EngineMode.TurnBased };
    const { state: s0, playerId } = createRealPlayerEntity(baseState);
    let state = applyCharacterCreationToPlayer(s0, playerId, buildCrusaderLevel1Draft());
    state = giveAndEquipItem(state, playerId, 'longsword').state;

    // 5 readied maneuvers + Extra Granted Maneuver -> 3 initially granted, 2 withheld!
    state = runActorTurnStart(state, playerId);
    const deck0 = getComponent(state, playerId, ComponentType.TacticalDeck) as TacticalDeckComponent;
    const cDeck0 = deck0.decks['crusader_maneuvers']!;
    expect(cDeck0.readiedIds).toHaveLength(5);
    expect(cDeck0.grantedIds).toHaveLength(3);
    expect(cDeck0.withheldIds).toHaveLength(2);
    expect(cDeck0.expendedIds).toHaveLength(0);

    // Live HUD hotbar shows all 3 granted maneuvers and NONE of the withheld maneuvers; Stance bar shows Martial Spirit!
    const hotbar0 = buildActorHotbarSlots(getDnD35EntityData(state, playerId), state, playerId);
    for (const grantedId of cDeck0.grantedIds) {
      expect(
        hotbar0.some((s) => s.actionPayload?.kind === 'ability' && s.actionPayload.id === `maneuver:${grantedId}`)
      ).toBe(true);
    }
    for (const withheldId of cDeck0.withheldIds) {
      expect(
        hotbar0.some((s) => s.actionPayload?.kind === 'ability' && s.actionPayload.id === `maneuver:${withheldId}`)
      ).toBe(false);
    }
    const stanceModes = buildActorStanceModes(getDnD35EntityData(state, playerId), 1);
    expect(stanceModes.some((m) => m.groupId === 'martial_stance' && m.id === 'martial_spirit')).toBe(true);

    // Initiate the first granted maneuver through live UseAbility -> TargetingMode -> resolveAimedAction!
    const firstGrantedId = cDeck0.grantedIds[0]!;
    const pPos = getComponent(state, playerId, ComponentType.Position) as PositionComponent;
    const foeTile = findOpenNeighborTile(state, pPos);
    const foeSpawn = spawnCombatActor(state, {
      name: 'Training Dummy',
      x: foeTile.x,
      y: foeTile.y,
      factionId: 'monster',
      hp: 200,
      maxHp: 200,
      ac: 5
    });
    state = foeSpawn.state;

    const useRes = dnd35eRulesetContract.resolveUseAbility!(state, {
      type: IntentType.UseAbility,
      entityId: playerId,
      effectId: `maneuver:${firstGrantedId}`
    });
    expect(useRes?.success).toBe(true);
    expect(useRes?.state.targetingMode?.context?.verb).toBe('initiate_maneuver');
    const aimedRes = dnd35eRulesetContract.resolveAimedAction!(
      useRes!.state,
      playerId,
      { x: foeTile.x, y: foeTile.y },
      useRes!.state.targetingMode!.context!
    );
    expect(aimedRes.success).toBe(true);
    state = aimedRes.state;

    const deckAfterStrike = (getComponent(state, playerId, ComponentType.TacticalDeck) as TacticalDeckComponent).decks[
      'crusader_maneuvers'
    ]!;
    expect(deckAfterStrike.grantedIds).not.toContain(firstGrantedId);
    expect(deckAfterStrike.expendedIds).toContain(firstGrantedId);

    // Turn 1 End: grants 1 withheld card -> 1 withheld left
    state = runActorTurnEnd(state, playerId);
    const deckAfterT1 = (getComponent(state, playerId, ComponentType.TacticalDeck) as TacticalDeckComponent).decks[
      'crusader_maneuvers'
    ]!;
    expect(deckAfterT1.withheldIds).toHaveLength(1);
    expect(deckAfterT1.grantedIds).toHaveLength(3);

    // Turn 2 End: grants final withheld card -> 0 withheld left
    state = runActorTurnStart(state, playerId);
    state = runActorTurnEnd(state, playerId);
    const deckAfterT2 = (getComponent(state, playerId, ComponentType.TacticalDeck) as TacticalDeckComponent).decks[
      'crusader_maneuvers'
    ]!;
    expect(deckAfterT2.withheldIds).toHaveLength(0);
    expect(deckAfterT2.grantedIds).toHaveLength(4);

    // Turn 3 End: no withheld left -> automatic full recovery of expended cards & fresh 3-card initial draw!
    state = runActorTurnStart(state, playerId);
    state = runActorTurnEnd(state, playerId);
    const deckAfterReset = (getComponent(state, playerId, ComponentType.TacticalDeck) as TacticalDeckComponent).decks[
      'crusader_maneuvers'
    ]!;
    expect(deckAfterReset.expendedIds).toHaveLength(0);
    expect(deckAfterReset.grantedIds).toHaveLength(3);
    expect(deckAfterReset.withheldIds).toHaveLength(2);
  });

  test('3. Steely Resolve (hp_first vs buffer_first Toggle), Self-Turn Next-Turn Deferral & Furious Counterstrike', () => {
    const baseState = { ...buildGameState(campaign), engineMode: EngineMode.TurnBased };
    const { state: s0, playerId } = createLevel1Crusader(baseState);
    let state = s0;

    const maxHp = (getComponent(state, playerId, ComponentType.Fighter) as FighterComponent).maxHp;
    const baseDag = evaluateDnD35eEntityDAG(state, playerId)!;

    // Off-turn hit for 7 slashing damage: 5 absorbed into Steely Resolve (`pendingDrainAmount`), 2 overflow hits HP!
    state = addComponent(state, playerId, {
      type: ComponentType.Damage,
      instances: [{ amount: 7, tags: ['melee', 'slashing', 'untyped'] }]
    });
    state = processDnD35eDamage(state);

    const buf1 = getComponent(state, playerId, ComponentType.DelayedDamageBuffer) as DelayedDamageBufferComponent;
    expect(buf1.maxCapacity).toBe(5);
    expect(buf1.pendingDrainAmount).toBe(5);
    expect(buf1.bufferedAmount).toBe(5);
    expect((getComponent(state, playerId, ComponentType.Fighter) as FighterComponent).hp).toBe(maxHp - 2);

    // Furious Counterstrike (ToB p. 10): 5..9 buffered = +2 attack and +2 damage live in DAG!
    const furiousDag = evaluateDnD35eEntityDAG(state, playerId)!;
    expect(furiousDag.dagResult.attackBonus - baseDag.dagResult.attackBonus).toBe(2);
    expect(furiousDag.dagResult.damageBonus - baseDag.dagResult.damageBonus).toBe(2);

    // Toggle healing priority to `buffer_first` via Console stance bar -> heal 3 HP -> reduces buffer 5 -> 2, HP unchanged!
    const doc0 = getComponent(state, playerId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent | undefined;
    state = addComponent(
      state,
      playerId,
      toggleConsoleStanceGroup(doc0, 'steely_resolve_heal_priority', 'buffer_first', false)
    );
    state = applyDnD35eHealingToActor(state, playerId, 3).state;
    expect((getComponent(state, playerId, ComponentType.DelayedDamageBuffer) as DelayedDamageBufferComponent).bufferedAmount).toBe(2);
    expect((getComponent(state, playerId, ComponentType.Fighter) as FighterComponent).hp).toBe(maxHp - 2);
    // At 1..4 buffered (2), Furious Counterstrike drops cleanly to +1!
    const furiousDagTier1 = evaluateDnD35eEntityDAG(state, playerId)!;
    expect(furiousDagTier1.dagResult.attackBonus - baseDag.dagResult.attackBonus).toBe(1);

    // Toggle back to `hp_first` -> heal 4 HP -> restores 2 missing HP to full first, then overflows 2 to clear buffer!
    const doc1 = getComponent(state, playerId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent;
    state = addComponent(
      state,
      playerId,
      toggleConsoleStanceGroup(doc1, 'steely_resolve_heal_priority', 'hp_first', false)
    );
    state = applyDnD35eHealingToActor(state, playerId, 4).state;
    expect((getComponent(state, playerId, ComponentType.Fighter) as FighterComponent).hp).toBe(maxHp);
    expect((getComponent(state, playerId, ComponentType.DelayedDamageBuffer) as DelayedDamageBufferComponent).bufferedAmount).toBe(0);

    // Start Crusader's turn (`isActorsOwnTurn = true`), take 3 self-turn damage (e.g. AoO/Fire Shield):
    // Enters `deferredNextTurnAmount = 3`, must NOT drain at end of CURRENT turn!
    state = runActorTurnStart(state, playerId);
    state = addComponent(state, playerId, {
      type: ComponentType.Damage,
      instances: [{ amount: 3, tags: ['fire'] }]
    });
    state = processDnD35eDamage(state);
    const bufSelfTurn = getComponent(state, playerId, ComponentType.DelayedDamageBuffer) as DelayedDamageBufferComponent;
    expect(bufSelfTurn.pendingDrainAmount).toBe(0);
    expect(bufSelfTurn.deferredNextTurnAmount).toBe(3);

    // End current turn: 0 HP lost now; deferred promotes to `pendingDrainAmount = 3`!
    state = runActorTurnEnd(state, playerId);
    expect((getComponent(state, playerId, ComponentType.Fighter) as FighterComponent).hp).toBe(maxHp);
    const bufPromoted = getComponent(state, playerId, ComponentType.DelayedDamageBuffer) as DelayedDamageBufferComponent;
    expect(bufPromoted.pendingDrainAmount).toBe(3);
    expect(bufPromoted.deferredNextTurnAmount).toBe(0);

    // Next turn start + next turn end: drains the 3 delayed damage directly onto HP without re-buffering!
    state = runActorTurnStart(state, playerId);
    state = runActorTurnEnd(state, playerId);
    expect((getComponent(state, playerId, ComponentType.Fighter) as FighterComponent).hp).toBe(maxHp - 3);
    const bufCleared = getComponent(state, playerId, ComponentType.DelayedDamageBuffer) as DelayedDamageBufferComponent;
    expect(bufCleared.bufferedAmount).toBe(0);
    const dagCleared = evaluateDnD35eEntityDAG(state, playerId)!;
    expect(dagCleared.dagResult.attackBonus).toBe(baseDag.dagResult.attackBonus);
  });

  test('4. Live Combat Execution of All 6 Benchmark Maneuvers & Stance (Authentic Chronological Leveling & Natural Deck Cycling)', () => {
    const baseState = { ...buildGameState(campaign), engineMode: EngineMode.TurnBased };
    const { state: s0, playerId } = createRealPlayerEntity(baseState);
    let state = applyCharacterCreationToPlayer(s0, playerId, buildCrusaderLevel1Draft());
    state = giveAndEquipItem(state, playerId, 'longsword').state;

    // Chronologically level Crusader 1 -> 8 learning every benchmark maneuver at its exact RAW Initiator Level!
    for (let lvl = 2; lvl <= 8; lvl++) {
      state = mustLevelUp(state, playerId, {
        classId: 'crusader',
        hpMethod: 'average',
        ...(lvl % 4 === 0 ? { abilityScoreIncrease: 'str' } : {}),
        selectedFeats: lvl === 3 || lvl === 6 ? ['toughness'] : [],
        addedSkillRanks: { intimidate: 1, diplomacy: 1, balance: 1, martial_lore: 1 },
        ...(lvl === 3 ? { selectedManeuvers: ['mountain_hammer'] } : {}),
        ...(lvl === 5 ? { selectedManeuvers: ['revitalizing_strike'] } : {}),
        ...(lvl === 7 ? { selectedManeuvers: ['white_raven_strike'] } : {}),
        ...(lvl === 8
          ? {
              swappedManeuver: { removeId: 'vanguard_strike', addId: 'divine_surge' },
              readiedManeuvers: [
                'douse_the_flames',
                'mountain_hammer',
                'revitalizing_strike',
                'white_raven_strike',
                'divine_surge'
              ]
            }
          : {})
      });
    }
    state = refreshResourcePools(state, playerId, 'rest_8h');

    const pPos = getComponent(state, playerId, ComponentType.Position) as PositionComponent;
    const foeTile = findOpenNeighborTile(state, pPos);
    const foe = spawnCombatActor(state, {
      name: 'Iron Sentinel',
      x: foeTile.x,
      y: foeTile.y,
      factionId: 'monster',
      hp: 300,
      maxHp: 300,
      ac: 10,
      dndData: {
        damageReduction: { amount: 15, bypassTags: ['-'] },
        actionBudget: createRoundActionBudget({ dexModifier: 2, hasCombatReflexes: true })
      }
    });
    state = foe.state;

    const allyTile = findOpenNeighborTile(state, { x: pPos.x + 1, y: pPos.y });
    const ally = spawnCombatActor(state, {
      name: 'Wounded Squire',
      x: allyTile.x,
      y: allyTile.y,
      factionId: 'player',
      hp: 40,
      maxHp: 80
    });
    state = ally.state;

    // 4a. Activate Martial Spirit Stance via live resolveUseAbility -> melee hit heals injured ally within 30 ft by 2 HP!
    state = runActorTurnStart(state, playerId);
    const stanceAct = dnd35eRulesetContract.resolveUseAbility!(state, {
      type: IntentType.UseAbility,
      entityId: playerId,
      effectId: 'maneuver:martial_spirit'
    });
    expect(stanceAct?.success).toBe(true);
    state = stanceAct!.state;

    // 4b. Douse the Flames -> natural turn cycling until granted, hits foe, suppresses target AoO, Martial Spirit heals Squire (+2 HP)!
    state = advanceTurnsUntilManeuverGranted(state, playerId, 'crusader_maneuvers', 'douse_the_flames');
    const douseRes = executeDnD35eManeuverInitiation(state, playerId, 'douse_the_flames', foe.id, {
      forcedAttackRoll: 15
    });
    expect(douseRes.success).toBe(true);
    state = douseRes.state;
    expect(getDnD35EntityData(state, foe.id).actionBudget?.aooRemaining).toBe(0);
    expect((getComponent(state, ally.id, ComponentType.Fighter) as FighterComponent).hp).toBe(42);

    // 4c. Mountain Hammer -> blocked while airborne (z > 0), hotbar disables slot; succeeds on solid ground, bypasses DR 15/- AND Adamantine Door Hardness 25!
    state = advanceTurnsUntilManeuverGranted(state, playerId, 'crusader_maneuvers', 'mountain_hammer');
    state = addComponent(state, playerId, { ...pPos, z: 10 });
    const hotbarAir = buildActorHotbarSlots(getDnD35EntityData(state, playerId), state, playerId);
    const mhAirSlot = hotbarAir.find((s) => s.actionPayload?.kind === 'ability' && s.actionPayload.id === 'maneuver:mountain_hammer');
    expect(mhAirSlot?.isDisabled).toBe(true);
    const airRes = executeDnD35eManeuverInitiation(state, playerId, 'mountain_hammer', foe.id);
    expect(airRes.success).toBe(false);

    state = addComponent(state, playerId, { ...pPos, z: 0 });
    const [sDoor, doorId] = createEntity(state);
    state = addComponent(sDoor, doorId, { type: ComponentType.Position, x: foeTile.x, y: foeTile.y, z: 0 });
    state = addComponent(state, doorId, { type: ComponentType.Identity, name: 'Vault Adamantine Door', mannerisms: [] });
    state = addComponent(state, doorId, {
      type: ComponentType.Structural,
      kind: 'door',
      objectSize: 'large',
      materialTag: 'adamantine',
      hp: 60,
      maxHp: 60,
      hardness: 25,
      breakDc: 28,
      blocksMovement: true,
      blocksLoS: true
    } satisfies StructuralComponent);

    // Mountain Hammer against Hardened Door (25 hardness bypassed completely through unified resolveDnD35eMeleeAttack!)
    const mhDoorRes = executeDnD35eManeuverInitiation(state, playerId, 'mountain_hammer', doorId);
    expect(mhDoorRes.success).toBe(true);
    const doorAfter = getComponent(mhDoorRes.state, doorId, ComponentType.Structural) as StructuralComponent;
    expect(doorAfter.hp).toBeLessThan(60);

    // Naturally cycle Crusader deck until Mountain Hammer is granted again for creature DR 15/- check
    state = advanceTurnsUntilManeuverGranted(mhDoorRes.state, playerId, 'crusader_maneuvers', 'mountain_hammer');
    const foeHpBeforeMh = (getComponent(state, foe.id, ComponentType.Fighter) as FighterComponent).hp;
    const mhFoeRes = executeDnD35eManeuverInitiation(state, playerId, 'mountain_hammer', foe.id, {
      forcedAttackRoll: 15
    });
    expect(mhFoeRes.success).toBe(true);
    state = mhFoeRes.state;
    const foeHpAfterMh = (getComponent(state, foe.id, ComponentType.Fighter) as FighterComponent).hp;
    expect(foeHpBeforeMh - foeHpAfterMh).toBeGreaterThanOrEqual(6);

    // 4d. Revitalizing Strike -> blocks inanimate door, succeeds on foe and heals Squire (3d6 + IL(8) + Martial Spirit 2)
    state = advanceTurnsUntilManeuverGranted(state, playerId, 'crusader_maneuvers', 'revitalizing_strike');
    expect(executeDnD35eManeuverInitiation(state, playerId, 'revitalizing_strike', doorId).success).toBe(false);
    const sqHpBeforeRev = (getComponent(state, ally.id, ComponentType.Fighter) as FighterComponent).hp;
    const revRes = executeDnD35eManeuverInitiation(state, playerId, 'revitalizing_strike', foe.id, {
      forcedAttackRoll: 15,
      preferredHealRecipientId: ally.id
    });
    expect(revRes.success).toBe(true);
    state = revRes.state;
    const sqHpAfterRev = (getComponent(state, ally.id, ComponentType.Fighter) as FighterComponent).hp;
    expect(sqHpAfterRev - sqHpBeforeRev).toBeGreaterThanOrEqual(13);

    // 4e. White Raven Strike -> renders foe `flat_footed` until foe's next `onDnD35eActorTurnStart`
    state = advanceTurnsUntilManeuverGranted(state, playerId, 'crusader_maneuvers', 'white_raven_strike');
    const wrRes = executeDnD35eManeuverInitiation(state, playerId, 'white_raven_strike', foe.id, {
      forcedAttackRoll: 15
    });
    expect(wrRes.success).toBe(true);
    state = wrRes.state;
    expect(getDnD35EntityData(state, foe.id).conditions).toContain('flat_footed');
    state = onDnD35eActorTurnStart(state, foe.id);
    expect(getDnD35EntityData(state, foe.id).conditions).not.toContain('flat_footed');

    // 4f. Divine Surge (+8d8) + Crusader Smite (+CHA hit, +8 dmg)!
    state = advanceTurnsUntilManeuverGranted(state, playerId, 'crusader_maneuvers', 'divine_surge');
    const smiteRes = executeDnD35eResourcePoolAbility(state, playerId, 'crusader_smite');
    expect(smiteRes.success).toBe(true);
    state = smiteRes.state;
    const foeHpBeforeSurge = (getComponent(state, foe.id, ComponentType.Fighter) as FighterComponent).hp;
    const surgeRes = executeDnD35eManeuverInitiation(state, playerId, 'divine_surge', foe.id, {
      forcedAttackRoll: 15
    });
    expect(surgeRes.success).toBe(true);
    state = surgeRes.state;
    const foeHpAfterSurge = (getComponent(state, foe.id, ComponentType.Fighter) as FighterComponent).hp;
    expect(foeHpBeforeSurge - foeHpAfterSurge).toBeGreaterThanOrEqual(6);
  });

  test('5. Crusader L1–L20 Progression: Indomitable Soul (No-Stack w/ Divine Grace), Zealous Surge Reroll, Diehard, Mettle, Maneuver Swap & Steely Resolve 30', () => {
    const baseState = { ...buildGameState(campaign), engineMode: EngineMode.TurnBased };
    const { state: s0, playerId } = createLevel1Crusader(baseState);
    let state = s0;

    // L2: Indomitable Soul (+CHA 3 to Will)
    state = mustLevelUp(state, playerId, {
      classId: 'crusader',
      hpMethod: 'average',
      selectedFeats: [],
      addedSkillRanks: { intimidate: 1, diplomacy: 1, balance: 1, martial_lore: 1 }
    });
    const dagL2 = evaluateDnD35eEntityDAG(state, playerId)!;
    // Base Will 0 + Indomitable Soul +3 (CHA 16) = +3
    expect(dagL2.dagResult.saves.will).toBe(3);

    // L3: Zealous Surge (1/day failed save reroll)
    state = mustLevelUp(state, playerId, {
      classId: 'crusader',
      hpMethod: 'average',
      selectedFeats: ['toughness'],
      selectedStances: [],
      selectedManeuvers: [],
      addedSkillRanks: { intimidate: 1, diplomacy: 1 }
    });
    const poolsL3 = getComponent(state, playerId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(poolsL3.pools['zealous_surge']?.max).toBe(1);

    // L4: Steely Resolve 10; invalid swap to Lv3 maneuver fails at IL 4, normal L4 succeeds cleanly!
    const badSwapIl4 = applyLevelUpToActor(state, playerId, {
      classId: 'crusader',
      hpMethod: 'average',
      abilityScoreIncrease: 'cha',
      selectedFeats: [],
      addedSkillRanks: { intimidate: 1 },
      swappedManeuver: { removeId: 'douse_the_flames', addId: 'revitalizing_strike' }
    });
    expect(badSwapIl4.success).toBe(false);
    expect(badSwapIl4.errorReason).toContain('exceeds Initiator Level 4 max');

    state = mustLevelUp(state, playerId, {
      classId: 'crusader',
      hpMethod: 'average',
      abilityScoreIncrease: 'cha', // CHA 17
      selectedFeats: [],
      addedSkillRanks: { intimidate: 1 },
      swappedManeuver: { removeId: 'stone_bones', addId: 'mountain_hammer' }
    });
    expect((getComponent(state, playerId, ComponentType.DelayedDamageBuffer) as DelayedDamageBufferComponent).maxCapacity).toBe(10);

    // L5: Maneuver swap forbidden on odd levels
    const oddSwapL5 = applyLevelUpToActor(state, playerId, {
      classId: 'crusader',
      hpMethod: 'average',
      selectedFeats: [],
      addedSkillRanks: { intimidate: 1 },
      swappedManeuver: { removeId: 'mountain_hammer', addId: 'stone_bones' }
    });
    expect(oddSwapL5.success).toBe(false);

    state = mustLevelUp(state, playerId, {
      classId: 'crusader',
      hpMethod: 'average',
      selectedFeats: [],
      selectedManeuvers: [],
      addedSkillRanks: { intimidate: 1 }
    });

    // L6: Crusader Smite (1/day) + Legal Maneuver Swap on even level (swap mountain_hammer -> revitalizing_strike at IL 6)!
    state = mustLevelUp(state, playerId, {
      classId: 'crusader',
      hpMethod: 'average',
      selectedFeats: ['improved_initiative'],
      addedSkillRanks: { intimidate: 1 },
      swappedManeuver: { removeId: 'mountain_hammer', addId: 'revitalizing_strike' }
    });
    const dndL6 = getDnD35EntityData(state, playerId);
    expect(dndL6.knownManeuvers).not.toContain('mountain_hammer');
    expect(dndL6.knownManeuvers).toContain('revitalizing_strike');
    const poolsL6 = getComponent(state, playerId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(poolsL6.pools['crusader_smite']?.max).toBe(1);

    // Level L7..L20 through live applyLevelUpToActor!
    const featByLevel: Record<number, readonly string[]> = {
      9: ['blind_fight'],
      12: ['great_fortitude'],
      15: ['lightning_reflexes'],
      18: ['weapon_focus:longsword']
    };
    for (let lvl = 7; lvl <= 20; lvl++) {
      state = mustLevelUp(state, playerId, {
        classId: 'crusader',
        hpMethod: 'average',
        ...(lvl % 4 === 0 ? { abilityScoreIncrease: 'cha' } : {}),
        selectedFeats: featByLevel[lvl] ? [...featByLevel[lvl]] : [],
        addedSkillRanks: { intimidate: 1 },
        ...(lvl === 7 ? { selectedManeuvers: ['white_raven_strike'] } : {}),
        ...(lvl === 9 ? { selectedManeuvers: ['divine_surge'] } : {})
      });
      if (lvl === 10) {
        const dndL10 = getDnD35EntityData(state, playerId);
        expect(dndL10.activeClassFeatures).toContain('crusader_diehard');
        expect(dndL10.feats).toContain('diehard');
      }
      if (lvl === 13) {
        const dndL13 = getDnD35EntityData(state, playerId);
        expect(dndL13.activeClassFeatures).toContain('mettle');
      }
      if (lvl === 18) {
        const poolsL18 = getComponent(state, playerId, ComponentType.ResourcePool) as ResourcePoolComponent;
        expect(poolsL18.pools['crusader_smite']?.max).toBe(2);
      }
    }

    // L20 assertions: Steely Resolve capacity 30 & Furious Counterstrike reaches +6 when buffer >= 25!
    const bufL20 = getComponent(state, playerId, ComponentType.DelayedDamageBuffer) as DelayedDamageBufferComponent;
    expect(bufL20.maxCapacity).toBe(30);
    const dagL20Base = evaluateDnD35eEntityDAG(state, playerId)!;
    state = addComponent(state, playerId, {
      type: ComponentType.Damage,
      instances: [{ amount: 28, tags: ['slashing'] }]
    });
    state = processDnD35eDamage(state);
    const dagL20Furious = evaluateDnD35eEntityDAG(state, playerId)!;
    expect(dagL20Furious.dagResult.attackBonus - dagL20Base.dagResult.attackBonus).toBe(6);
    expect(dagL20Furious.dagResult.damageBonus - dagL20Base.dagResult.damageBonus).toBe(6);

    // Mettle (L13+): successful Fort/Will partial/half saves take 0 damage / negate partial effect!
    const mettleSaveRes = resolveSavingThrow({
      saveType: 'fort',
      baseSave: 12,
      abilityModifier: 2,
      dc: 20,
      isFortOrWillPartialEffect: true,
      hasMettle: true,
      forcedNaturalRoll: 15
    });
    expect(mettleSaveRes.success).toBe(true);
    expect(mettleSaveRes.damageMultiplier).toBe(0);

    // Live Spell Execution: Zealous Surge (auto-reroll failed save once) + Mettle (0 negative damage on Will half success)!
    // Build a real Cleric 9 enemy caster positioned outside Crusader's 5ft melee reach (no defensive cast RNG consumed)
    const pPos = getComponent(state, playerId, ComponentType.Position) as PositionComponent;
    let priestTile = { x: pPos.x + 2, y: pPos.y };
    for (const [dx, dy] of [
      [2, 0],
      [-2, 0],
      [0, 2],
      [0, -2],
      [3, 0],
      [0, 3]
    ] as const) {
      const cx = pPos.x + dx;
      const cy = pPos.y + dy;
      const tid = state.map.tiles[cy]?.[cx];
      if (tid && state.campaign.tiles[tid]?.walkable) {
        priestTile = { x: cx, y: cy };
        break;
      }
    }
    const [sCaster0, priestId] = createEntity(state);
    let casterState = addComponent(sCaster0, priestId, { type: ComponentType.Actor, speed: 100 });
    casterState = addComponent(casterState, priestId, {
      type: ComponentType.Position,
      x: priestTile.x,
      y: priestTile.y,
      z: 0
    });
    casterState = addComponent(casterState, priestId, { type: ComponentType.Faction, factionId: 'player' });
    casterState = addComponent(casterState, priestId, {
      type: ComponentType.Fighter,
      hp: 10,
      maxHp: 10,
      attack: 0,
      defense: 10,
      level: 1,
      xp: 0,
      xpGiven: 0
    });
    casterState = addComponent(casterState, priestId, { type: ComponentType.Inventory, items: [], baseCapacity: 30 });
    casterState = addComponent(casterState, priestId, {
      type: ComponentType.Equipment,
      slots: buildAnatomyEquipmentSlots('humanoid_biped')
    });
    casterState = applyCharacterCreationToPlayer(casterState, priestId, {
      characterName: 'Enemy Priest',
      raceId: 'human',
      alignment: 'LE',
      classId: 'cleric',
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 10, dex: 10, con: 14, int: 10, wis: 18, cha: 12 },
      selectedAcfs: [],
      domains: ['destruction', 'evil'],
      prohibitedSchools: [],
      deityFavoredWeaponId: 'heavy_mace',
      skillRanks: { concentration: 4, knowledge_religion: 4 },
      selectedFeats: ['toughness', 'improved_initiative'],
      knownSpells: [],
      equipmentPackageId: 'pkg_cleric'
    });
    for (let cl = 2; cl <= 9; cl++) {
      casterState = mustLevelUp(casterState, priestId, {
        classId: 'cleric',
        hpMethod: 'average',
        ...(cl % 4 === 0 ? { abilityScoreIncrease: 'wis' } : {}),
        selectedFeats: cl === 3 ? ['iron_will'] : cl === 6 ? ['great_fortitude'] : cl === 9 ? ['lightning_reflexes'] : [],
        addedSkillRanks: { concentration: 1, knowledge_religion: 1 }
      });
    }
    state = prepareSpellIntoSlot(casterState, priestId, 'cleric', 'inflict_light_wounds_mass', 'general', 5);
    state = addComponent(state, priestId, { type: ComponentType.Faction, factionId: 'monster' });
    const preparedSlotId =
      getDnD35EntityData(state, priestId)
        .spellbooksByClass?.['cleric']?.preparedSlots?.find((s) => s.preparedSpellId === 'inflict_light_wounds_mass')
        ?.slotId ?? 'cleric_5_0';

    // Clear existing delayed damage first so Crusader HP delta is clean
    const fighterPreSpell = getComponent(state, playerId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, playerId, {
      ...bufL20,
      bufferedAmount: 0,
      pendingDrainAmount: 0,
      deferredNextTurnAmount: 0
    });
    // Crusader Will is +11 vs Cleric 9 Mass Inflict Light Wounds DC 20 (10 + 5 spell + 5 WIS 20):
    // Find a deterministic seed where first d20 is 2..8 (fail < 20) and second d20 is >= 10 (pass >= 20)!
    let zealousSeed = 1;
    for (let s = 1; s < 500; s++) {
      initRNG(s);
      const r1 = Math.floor(rng.getUniform() * 20) + 1;
      const r2 = Math.floor(rng.getUniform() * 20) + 1;
      if (r1 >= 2 && r1 <= 8 && r2 >= 10) {
        zealousSeed = s;
        break;
      }
    }
    initRNG(zealousSeed);
    const castRes = executeDnD35eSpellCast(state, priestId, { x: pPos.x, y: pPos.y }, {
      classId: 'cleric',
      spellId: 'inflict_light_wounds_mass',
      slotId: preparedSlotId
    });
    expect(castRes.success).toBe(true);
    state = castRes.state;
    const poolsAfterSpell = getComponent(state, playerId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(poolsAfterSpell.pools['zealous_surge']?.current).toBe(0);
    // Because reroll succeeded AND Mettle negates Will half spells cleanly, Crusader loses 0 HP!
    const fighterPostSpell = getComponent(state, playerId, ComponentType.Fighter) as FighterComponent;
    expect(fighterPostSpell.hp).toBe(fighterPreSpell.hp);

    // Indomitable Soul + Paladin Divine Grace mutual exclusion (must NOT double-add CHA to Will)!
    const palSetup = createRealPlayerEntity({ ...buildGameState(campaign), engineMode: EngineMode.TurnBased });
    let palState = applyCharacterCreationToPlayer(palSetup.state, palSetup.playerId, {
      characterName: 'Sir Paladin-Crusader',
      raceId: 'human',
      alignment: 'LG',
      classId: 'paladin',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 14, dex: 10, con: 14, int: 10, wis: 10, cha: 16 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { concentration: 4, diplomacy: 4 },
      selectedFeats: ['power_attack', 'toughness'],
      knownSpells: [],
      equipmentPackageId: 'pkg_paladin'
    });
    palState = mustLevelUp(palState, palSetup.playerId, {
      classId: 'paladin',
      hpMethod: 'average',
      selectedFeats: [],
      addedSkillRanks: { concentration: 1 }
    });
    const dagPal2 = evaluateDnD35eEntityDAG(palState, palSetup.playerId)!;
    const pal2WillBeforeCrusader = dagPal2.dagResult.saves.will;
    expect(pal2WillBeforeCrusader).toBeGreaterThanOrEqual(2);

    palState = mustLevelUp(palState, palSetup.playerId, {
      classId: 'crusader',
      hpMethod: 'average',
      selectedFeats: ['improved_initiative'],
      selectedStances: ['martial_spirit'],
      selectedManeuvers: ['douse_the_flames'],
      addedSkillRanks: { intimidate: 1 }
    });
    palState = mustLevelUp(palState, palSetup.playerId, {
      classId: 'crusader',
      hpMethod: 'average',
      abilityScoreIncrease: 'con',
      selectedFeats: [],
      addedSkillRanks: { intimidate: 1 }
    });
    const dagPal2Cru2 = evaluateDnD35eEntityDAG(palState, palSetup.playerId)!;
    // Paladin 2 (+0 base Will + Divine Grace) + Crusader 2 (+0 base Will): Indomitable Soul (+3 CHA) is suppressed by `feature:divine_grace`!
    expect(dagPal2Cru2.dagResult.saves.will).toBe(pal2WillBeforeCrusader);
  });

  test('6. SPOC #1 Reach & Reach Weapons, SPOC #2 Total Defense Gate & SPOC #3 Non-Spell Zealous Surge Reroll', () => {
    const baseState = { ...buildGameState(campaign), engineMode: EngineMode.TurnBased };
    const { state: s0, playerId } = createLevel1Crusader(baseState);
    let state = giveAndEquipItem(s0, playerId, 'longsword').state;
    // Level to Crusader 3 so Zealous Surge is unlocked
    state = mustLevelUp(state, playerId, { classId: 'crusader', hpMethod: 'average', selectedFeats: [], addedSkillRanks: { intimidate: 1 } });
    state = mustLevelUp(state, playerId, { classId: 'crusader', hpMethod: 'average', selectedFeats: ['toughness'], addedSkillRanks: { intimidate: 1 } });
    state = refreshResourcePools(state, playerId, 'rest_8h');
    state = advanceTurnsUntilManeuverGranted(state, playerId, 'crusader_maneuvers', 'douse_the_flames');

    const pPos = getComponent(state, playerId, ComponentType.Position) as PositionComponent;
    const farFoe = spawnCombatActor(state, {
      name: 'Far Goblin',
      x: pPos.x + 2,
      y: pPos.y,
      factionId: 'monster',
      hp: 50,
      maxHp: 50,
      ac: 10
    });
    state = farFoe.state;

    // Longsword (5 ft reach) MUST reject Martial Strike at 10 ft!
    const tooFarRes = executeDnD35eManeuverInitiation(state, playerId, 'douse_the_flames', farFoe.id, {
      forcedAttackRoll: 18
    });
    expect(tooFarRes.success).toBe(false);
    expect(tooFarRes.reason).toContain('melee reach');

    // Equip reach weapon (glaive = 10 ft reach, dead zone 5 ft): succeeds at 10 ft!
    const glaiveState = giveAndEquipItem(state, playerId, 'glaive').state;
    const reachHitRes = executeDnD35eManeuverInitiation(glaiveState, playerId, 'douse_the_flames', farFoe.id, {
      forcedAttackRoll: 18
    });
    expect(reachHitRes.success).toBe(true);

    // Total Defense blocks Martial Strike through unified SPOC #2 resolveDnD35eMeleeAttack!
    const nearFoe = spawnCombatActor(state, {
      name: 'Near Goblin',
      x: pPos.x + 1,
      y: pPos.y,
      factionId: 'monster',
      hp: 50,
      maxHp: 50,
      ac: 10
    });
    const tdState = addComponent(nearFoe.state, playerId, {
      type: ComponentType.TacticalDoctrine,
      powerAttackAmount: 0,
      combatExpertiseAmount: 0,
      fightingDefensively: false,
      totalDefense: true,
      activeStanceGroups: {}
    });
    const tdStrike = executeDnD35eManeuverInitiation(tdState, playerId, 'douse_the_flames', nearFoe.id, {
      forcedAttackRoll: 18
    });
    expect(tdStrike.success).toBe(false);
    expect(tdStrike.reason).toMatch(/Total Defense/i);

    // SPOC #3: Non-spell saving throw (e.g. trap/aura/harrier) automatically consumes Zealous Surge on fail!
    let rerollSeed = 1;
    for (let s = 1; s < 500; s++) {
      initRNG(s);
      const r1 = Math.floor(rng.getUniform() * 20) + 1;
      const r2 = Math.floor(rng.getUniform() * 20) + 1;
      if (r1 <= 3 && r2 >= 18) {
        rerollSeed = s;
        break;
      }
    }
    initRNG(rerollSeed);
    const saveOut = resolveActorSavingThrow({
      state,
      entityId: playerId,
      saveType: 'ref',
      saveModifier: 2,
      dc: 18
    });
    expect(saveOut.rerolledByFeatureName).toBe('Zealous Surge');
    expect(saveOut.success).toBe(true);
    const poolsAfter = getComponent(saveOut.state, playerId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(poolsAfter.pools['zealous_surge']?.current).toBe(0);
  });

  test('7. SPOC #4 Potion Buffer-First Healing, 8h Rest Encounter-Once Deck Recovery & Permanent Level Drain Rollback', () => {
    const baseState = { ...buildGameState(campaign), engineMode: EngineMode.TurnBased };
    const { state: s0, playerId } = createLevel1Crusader(baseState);
    let state = s0;
    // Level to Crusader 4 -> Steely Resolve 10
    for (let l = 2; l <= 4; l++) {
      state = mustLevelUp(state, playerId, {
        classId: 'crusader',
        hpMethod: 'average',
        ...(l === 4 ? { abilityScoreIncrease: 'con' } : {}),
        selectedFeats: l === 3 ? ['martial_study:stone_bones'] : [],
        addedSkillRanks: { intimidate: 1 }
      });
    }
    expect((getComponent(state, playerId, ComponentType.DelayedDamageBuffer) as DelayedDamageBufferComponent).maxCapacity).toBe(10);

    // Take 12 damage -> 10 buffered, 2 HP lost. Set buffer_first on DelayedDamageBuffer, drink Console heal potion!
    state = addComponent(state, playerId, {
      type: ComponentType.Damage,
      instances: [{ amount: 12, tags: ['slashing'] }]
    });
    state = processDnD35eDamage(state);
    const bufPre = getComponent(state, playerId, ComponentType.DelayedDamageBuffer) as DelayedDamageBufferComponent;
    const hpPre = (getComponent(state, playerId, ComponentType.Fighter) as FighterComponent).hp;
    state = addComponent(state, playerId, { ...bufPre, healPriority: 'buffer_first' });
    const healEffectId = Object.keys(state.campaign.effects).find((k) => state.campaign.effects[k]?.type === 'heal')!;
    const afterPotion = applyItemEffect(state, playerId, healEffectId, 'Healing Potion');
    const bufPost = getComponent(afterPotion, playerId, ComponentType.DelayedDamageBuffer) as DelayedDamageBufferComponent;
    expect(bufPost.bufferedAmount).toBeLessThan(bufPre.bufferedAmount);
    expect((getComponent(afterPotion, playerId, ComponentType.Fighter) as FighterComponent).hp).toBeGreaterThanOrEqual(hpPre);

    // Permanent Level Drain from Crusader 4 -> Crusader 3 shrinks DelayedDamageBuffer capacity 10 -> 5!
    const drain1 = applyPermanentLevelDrain(state, playerId, 1, rebuildActorStateFromLevelHistory);
    expect(drain1.success).toBe(true);
    expect((getComponent(drain1.state, playerId, ComponentType.DelayedDamageBuffer) as DelayedDamageBufferComponent).maxCapacity).toBe(5);

    // Fighter L1..2 with Martial Study (Diplomacy) -> expend encounter_once deck -> 8h rest recovers it -> level drain removes grantedClassSkills & deck!
    const ftr = createRealPlayerEntity(baseState);
    let ftrState = applyCharacterCreationToPlayer(ftr.state, ftr.playerId, {
      characterName: 'Rest Soldier',
      raceId: 'human',
      alignment: 'LN',
      classId: 'fighter',
      abilityMethod: 'point_buy',
      pointBuyBudget: 25,
      baseAbilityScores: { str: 14, dex: 12, con: 12, int: 12, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { climb: 4 },
      selectedFeats: ['power_attack', 'cleave', 'toughness'],
      knownSpells: [],
      equipmentPackageId: 'pkg_fighter'
    });
    ftrState = mustLevelUp(ftrState, ftr.playerId, {
      classId: 'fighter',
      hpMethod: 'average',
      selectedFeats: ['martial_study:douse_the_flames'],
      addedSkillRanks: { climb: 1 }
    });
    expect(getDnD35EntityData(ftrState, ftr.playerId).grantedClassSkills).toContain('diplomacy');
    const ftrPos = getComponent(ftrState, ftr.playerId, ComponentType.Position) as PositionComponent;
    const dummy = spawnCombatActor(ftrState, {
      name: 'Sparring Post',
      x: ftrPos.x + 1,
      y: ftrPos.y,
      factionId: 'monster',
      hp: 100,
      maxHp: 100,
      ac: 5
    });
    ftrState = runActorTurnStart(dummy.state, ftr.playerId);
    const expRes = executeDnD35eManeuverInitiation(ftrState, ftr.playerId, 'douse_the_flames', dummy.id, {
      forcedAttackRoll: 15
    });
    expect(expRes.success).toBe(true);
    expect((getComponent(expRes.state, ftr.playerId, ComponentType.TacticalDeck) as TacticalDeckComponent).decks['martial_study_standalone']?.expendedIds).toContain('douse_the_flames');

    // Remove hostile so rest is safe, then 8-hour rest recovers the encounter_once deck!
    const restedState = executeEightHourRest(removeEntity(expRes.state, dummy.id), ftr.playerId, 0.99);
    const restedDeck = (getComponent(restedState, ftr.playerId, ComponentType.TacticalDeck) as TacticalDeckComponent).decks['martial_study_standalone']!;
    expect(restedDeck.expendedIds).toHaveLength(0);
    expect(restedDeck.grantedIds).toContain('douse_the_flames');

    // Permanent level drain popping L2 (which granted martial_study:douse_the_flames) cleans up grantedClassSkills & TacticalDeck!
    const drainedFtr = applyPermanentLevelDrain(restedState, ftr.playerId, 1, rebuildActorStateFromLevelHistory);
    expect(drainedFtr.success).toBe(true);
    expect(getDnD35EntityData(drainedFtr.state, ftr.playerId).grantedClassSkills ?? []).not.toContain('diplomacy');
    expect(getComponent(drainedFtr.state, ftr.playerId, ComponentType.TacticalDeck)).toBeUndefined();
  });

  test('8. SPOC #6 Shared Validation (True Neutral Rejection, L1 Illegal Maneuver Filter, Martial Study 3x Cap) & Initiator UI Smoke Checks', () => {
    const baseState = { ...buildGameState(campaign), engineMode: EngineMode.TurnBased };
    const sys = getDnD35SystemContent(baseState.campaign)!;

    // 8a. True Neutral Crusader rejected at creation!
    const tnDraft = buildCrusaderLevel1Draft({ alignment: 'TN' });
    const tnCheck = validateCharacterCreationStep(tnDraft, 'class', sys);
    expect(tnCheck.valid).toBe(false);
    expect(tnCheck.reason).toContain('requires alignment');

    // 8b. Illegal Lv 2 maneuver at Level 1 rejected by validateCharacterCreationStep AND stripped by applyCharacterCreationToPlayer!
    const badL1Draft = buildCrusaderLevel1Draft({
      selectedManeuvers: ['douse_the_flames', 'mountain_hammer', 'crusaders_strike', 'vanguard_strike', 'stone_bones']
    });
    const badL1Check = validateCharacterCreationStep(badL1Draft, 'maneuvers', sys);
    expect(badL1Check.valid).toBe(false);
    expect(badL1Check.reason).toContain('exceeds Initiator Level');

    const { state: sRaw, playerId: rawId } = createRealPlayerEntity(baseState);
    const sanitizedState = applyCharacterCreationToPlayer(sRaw, rawId, badL1Draft);
    expect(getDnD35EntityData(sanitizedState, rawId).knownManeuvers).not.toContain('mountain_hammer');

    // 8c. Martial Study 3x cap enforced!
    const ftrSetup = createRealPlayerEntity(baseState);
    let ftrState = applyCharacterCreationToPlayer(ftrSetup.state, ftrSetup.playerId, {
      characterName: 'Triple Student',
      raceId: 'human',
      alignment: 'LN',
      classId: 'fighter',
      abilityMethod: 'point_buy',
      pointBuyBudget: 25,
      baseAbilityScores: { str: 14, dex: 12, con: 12, int: 12, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { climb: 4 },
      selectedFeats: [
        'martial_study:douse_the_flames',
        'martial_study:crusaders_strike',
        'martial_study:stone_bones'
      ],
      knownSpells: [],
      equipmentPackageId: 'pkg_fighter'
    });
    const fourthStudyRes = applyLevelUpToActor(ftrState, ftrSetup.playerId, {
      classId: 'fighter',
      hpMethod: 'average',
      selectedFeats: ['martial_study:vanguard_strike'],
      addedSkillRanks: { climb: 1 }
    });
    expect(fourthStudyRes.success).toBe(false);
    expect(fourthStudyRes.errorReason).toContain('at most 3');

    // 8d. UI getFeatTargetOptions returns maneuvers for martial_study and stances for martial_stance!
    const validL1Draft = buildCrusaderLevel1Draft();
    const l1Ctx = buildCreationDraftPrerequisiteContext(validL1Draft, sys, []);
    const studyOpts = getFeatTargetOptions(sys, sys.feats['martial_study']!, l1Ctx);
    expect(studyOpts).toContain('douse_the_flames');
    expect(studyOpts).not.toContain('martial_spirit');
    expect(studyOpts).not.toContain('mountain_hammer');
    const stanceOpts = getFeatTargetOptions(sys, sys.feats['martial_stance']!, l1Ctx);
    expect(stanceOpts).toContain('martial_spirit');
    expect(stanceOpts).not.toContain('douse_the_flames');

    // 8e. Preact SSR smoke checks for <DnD35eSharedManeuversStep /> and <DnD35eSheetAttacksCol /> Initiator Card!
    const maneuversHtml = renderToString(
      h(DnD35eSharedManeuversStep, {
        sys,
        classDef: sys.classes['crusader']!,
        initiatorLevel: 1,
        maneuverSlots: 5,
        stanceSlots: 1,
        canSwapManeuver: false,
        priorKnownManeuvers: [],
        priorKnownStances: [],
        selectedManeuvers: validL1Draft.selectedManeuvers ?? [],
        selectedStances: validL1Draft.selectedStances ?? [],
        buildPrereqContext: (accM, accS) => buildCreationDraftPrerequisiteContext(validL1Draft, sys, [], accM, accS),
        onUpdateSelections: () => {}
      })
    );
    expect(maneuversHtml).toContain('IL 1');
    expect(maneuversHtml).toContain('Douse the Flames');
    expect(maneuversHtml).toContain('Martial Spirit');

    const { state: cruState, playerId: cruId } = createLevel1Crusader(baseState);
    const adapter = new DnD35UIAdapter();
    const sheetModel = adapter.getCharacterSheetData({ state: cruState, entityId: cruId });
    const evalResult = evaluateDnD35eEntityDAG(cruState, cruId);
    const sheetColHtml = renderToString(
      h(DnD35eSheetAttacksCol, {
        state: cruState,
        playerId: cruId,
        evalResult,
        sheetModel
      })
    );
    expect(sheetColHtml).toContain('Martial Initiator');
    expect(sheetColHtml).toContain('Initiator Level 1');
    expect(sheetColHtml).toContain('Steely Resolve');
  });
});
