import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent, refreshResourcePools, removeEntity } from '../src/core/ecs.ts';
import { confirmPendingSubTargetSelection } from '../src/rendering/ui/modals/SubTargetPickerModal.tsx';
import { createRoundActionBudget } from '../src/rulesets/dnd35e/action_economy.ts';
import { evaluateDnD35eEntityDAG } from '../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import {
  onDnD35eActorMovementStep,
  onDnD35eActorTurnStart,
  onDnD35eWorldHourElapsed
} from '../src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts';
import {
  applyCharacterCreationToPlayer,
  applyLevelUpToActor,
  type CharacterCreationDraft
} from '../src/rulesets/dnd35e/character_builder.ts';
import { executeCombatStrikeExchange } from '../src/rulesets/dnd35e/combat/combat_exchange_pipeline.ts';
import { resolveEffectiveDamageReduction } from '../src/rulesets/dnd35e/combat/damage_vitality.ts';
import {
  BAFFLED_STATUS_ID,
  evaluateHarrierBaffleOnTurnStart,
  executeHarrierHarryCommand,
  findActiveHarrierCompanion,
  HARRIED_STATUS_ID
} from '../src/rulesets/dnd35e/combat/harrier_orders.ts';
import { executeDnD35eResourcePoolAbility } from '../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import { DND35E_ABILITY_TAG, DND35E_TRAIT_TAG } from '../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { dnd35eRulesetContract } from '../src/rulesets/dnd35e/dnd35e_ruleset.ts';
import { applyNegativeLevelsToActor, syncActorResourcePoolsComponent } from '../src/rulesets/dnd35e/level_ledger.ts';
import { findPrimaryMeleeWeaponEntityId } from '../src/rulesets/dnd35e/magic/channel_spell.ts';
import { executeDnD35eSpellCast } from '../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { resolveSpellEffectiveCasterLevel } from '../src/rulesets/dnd35e/magic/spell_modifiers.ts';
import { getDnD35EntityData, resolveDnD35eRulesetOptions, setDnD35EntityData } from '../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35eValidVerbsForTarget } from '../src/rulesets/dnd35e/skill_verbs.ts';
import type { DnD35EntityData } from '../src/rulesets/dnd35e/types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { buildActorHotbarSlots, buildActorStanceModes } from '../src/rulesets/dnd35e/ui/dnd35e_ui_hotbar.ts';
import { grantItemToActorInventory } from '../src/systems/inventory.system.ts';
import { buildAnatomyEquipmentSlots, processEquipItemIntent } from '../src/systems/inventory/equipment_slots.ts';
import { toggleConsoleStanceGroup } from '../src/systems/stance.system.ts';
import { applyStatusEffect } from '../src/systems/status-effect.system.ts';
import { advanceWorldTimeBulk } from '../src/systems/world_time_skip.ts';
import {
  ComponentType,
  type FieldComponent,
  type FighterComponent,
  type InventoryComponent,
  type ItemComponent,
  type PositionComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent,
  type TagsComponent
} from '../src/types/components.types.ts';
import type { EntityId, GameState } from '../src/types/game-state.types.ts';
import { EngineMode } from '../src/types/game-state.types.ts';
import { IntentType } from '../src/types/intents/intent.enum.ts';
import { buildGameState, loadCampaignFromDisk } from './helpers.ts';

function spawnEnemyOrAllyActor(
  state: GameState,
  options: {
    readonly name: string;
    readonly x: number;
    readonly y: number;
    readonly factionId: string;
    readonly hp?: number;
    readonly maxHp?: number;
    readonly attack?: number;
    readonly ac?: number;
    readonly dndData?: Partial<DnD35EntityData>;
  }
): { readonly state: GameState; readonly id: EntityId } {
  const [createdState, id] = createEntity(state);
  let nextState = createdState;
  const baseData = getDnD35EntityData(nextState, id);
  const mergedData: DnD35EntityData = {
    ...baseData,
    ...options.dndData
  };
  nextState = addComponent(nextState, id, { type: ComponentType.Actor, speed: 100 });
  nextState = addComponent(nextState, id, { type: ComponentType.Position, x: options.x, y: options.y, z: 0 });
  nextState = addComponent(nextState, id, { type: ComponentType.Identity, name: options.name, mannerisms: [] });
  nextState = addComponent(nextState, id, { type: ComponentType.Faction, factionId: options.factionId });
  nextState = addComponent(nextState, id, {
    type: ComponentType.Fighter,
    hp: options.hp ?? 100,
    maxHp: options.maxHp ?? options.hp ?? 100,
    attack: options.attack ?? 10,
    defense: options.ac ?? 10,
    level: Math.max(1, mergedData.tracks.reduce((s, t) => s + t.levels, 0)),
    xp: 0,
    xpGiven: 0
  });
  nextState = addComponent(nextState, id, { type: ComponentType.Inventory, items: [], baseCapacity: 30 });
  nextState = addComponent(nextState, id, {
    type: ComponentType.Equipment,
    slots: buildAnatomyEquipmentSlots('humanoid_biped')
  });
  nextState = setDnD35EntityData(nextState, id, mergedData);
  const sys = getDnD35SystemContent(nextState.campaign) ?? undefined;
  if (sys) {
    nextState = syncActorResourcePoolsComponent(nextState, id, getDnD35EntityData(nextState, id), sys);
  }
  return { state: nextState, id };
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
    if (tileId && state.campaign.terrain[tileId]?.transparent) {
      return { x: cx, y: cy };
    }
  }
  return { x: origin.x, y: origin.y };
}

function mustLevelUp(
  state: GameState,
  actorId: EntityId,
  choice: Parameters<typeof applyLevelUpToActor>[2]
): GameState {
  const res = applyLevelUpToActor(state, actorId, choice);
  if (!res.success) {
    throw new Error(`Expected level-up (${choice.classId}) to succeed, but failed: ${res.errorReason}`);
  }
  return res.state;
}

function buildClericLightbringerDraft(overrides?: Partial<CharacterCreationDraft>): CharacterCreationDraft {
  return {
    name: 'Triel Fitheaben',
    raceId: 'human',
    alignment: 'NG',
    classId: 'cleric',
    abilityMethod: 'point_buy',
    pointBuyBudget: 36,
    baseAbilityScores: { str: 14, dex: 12, con: 14, int: 14, wis: 18, cha: 18 },
    domains: ['war', 'healing'],
    deityFavoredWeaponId: 'longsword',
    selectedAcfs: ['cleric_lightbringer_1'],
    selectedFeats: ['extra_turning', 'weapon_focus:longsword'],
    skillRanks: { knowledge_religion: 4, diplomacy: 4, concentration: 4, spot: 2 },
    knownSpells: [],
    ...overrides
  };
}

/**
 * Levels a real Human Lightbringer Cleric through Cleric 4 -> Ordained Champion `ocLevels` -> Knight of the Raven `kotrLevels`
 * strictly via `applyCharacterCreationToPlayer` and chronological `applyLevelUpToActor` (Rule #22).
 */
function buildTrielViaRealLevelUps(
  baseState: GameState,
  options: {
    readonly ocLevels: number;
    readonly kotrLevels: number;
    readonly rcLevels?: number;
    readonly clericDraftOverrides?: Partial<CharacterCreationDraft>;
  }
): { readonly state: GameState; readonly playerId: EntityId } {
  const created = createRealPlayerEntity(baseState);
  let state = applyCharacterCreationToPlayer(
    created.state,
    created.playerId,
    buildClericLightbringerDraft(options.clericDraftOverrides)
  );
  const playerId = created.playerId;

  // Cleric 2..4 (gains Undead Intuition at L2; raises knowledge_religion=7, diplomacy=8, spot=4)
  for (let lvl = 2; lvl <= 4; lvl++) {
    state = mustLevelUp(state, playerId, {
      classId: 'cleric',
      selectedFeats: lvl === 3 ? ['power_attack'] : [],
      addedSkillRanks: {
        knowledge_religion: 1,
        diplomacy: lvl === 2 ? 2 : 1,
        spot: lvl === 2 ? 0 : 1
      },
      ...(lvl === 4 ? { abilityScoreIncrease: 'wis' } : {})
    });
  }

  let totalCharLvl = 4;
  // Ordained Champion 1..ocLevels
  for (let oc = 1; oc <= options.ocLevels; oc++) {
    totalCharLvl += 1;
    const isGeneralFeatLvl = totalCharLvl % 3 === 0;
    const isAsiLvl = totalCharLvl % 4 === 0;
    if (oc === 1) {
      state = mustLevelUp(state, playerId, {
        classId: 'ordained_champion',
        addedDomains: ['law'],
        tradedDomainPowers: ['war', 'healing'],
        selectedFeats: ['parrying_shield', 'cleave'],
        tradedDomainsForDevotion: [{ domainId: 'law', devotionFeatId: 'law_devotion' }],
        addedSkillRanks: { diplomacy: 1, knowledge_religion: 1 }
      });
    } else {
      const generalFeats: string[] = [];
      if (isGeneralFeatLvl) {
        generalFeats.push(
          totalCharLvl === 6 ? 'divine_metamagic' : totalCharLvl === 9 ? 'holy_warrior' : 'extend_spell'
        );
      }
      state = mustLevelUp(state, playerId, {
        classId: 'ordained_champion',
        selectedFeats: generalFeats,
        addedSkillRanks: { concentration: 1 },
        ...(oc === 2 || oc === 3 || oc === 5 ? { advancedSpellcastingClassIds: ['cleric'] } : {}),
        ...(isAsiLvl ? { abilityScoreIncrease: 'wis' } : {})
      });
    }
  }

  // Knight of the Raven 1..kotrLevels
  for (let k = 1; k <= options.kotrLevels; k++) {
    totalCharLvl += 1;
    const isGeneralFeatLvl = totalCharLvl % 3 === 0;
    const isAsiLvl = totalCharLvl % 4 === 0;
    const generalFeats: string[] = [];
    if (isGeneralFeatLvl) {
      if (totalCharLvl === 9) generalFeats.push('holy_warrior');
      else if (totalCharLvl === 12) generalFeats.push('practiced_spellcaster');
      else if (totalCharLvl === 15) generalFeats.push('endurance');
      else generalFeats.push('toughness');
    }
    state = mustLevelUp(state, playerId, {
      classId: 'knight_of_the_raven',
      selectedFeats: generalFeats,
      addedSkillRanks: { knowledge_religion: 1 },
      ...(k >= 2 ? { advancedSpellcastingClassIds: ['cleric'] } : {}),
      ...(isAsiLvl ? { abilityScoreIncrease: 'wis' } : {})
    });
  }

  // Righteous Cohort of Kiri-Jolith 1..rcLevels
  for (let r = 1; r <= (options.rcLevels ?? 0); r++) {
    totalCharLvl += 1;
    const isGeneralFeatLvl = totalCharLvl % 3 === 0;
    const isAsiLvl = totalCharLvl % 4 === 0;
    const feats: string[] = [];
    if (isGeneralFeatLvl) {
      if (totalCharLvl === 9) feats.push('holy_warrior');
      else if (totalCharLvl === 12) feats.push('practiced_spellcaster');
      else if (totalCharLvl === 15) feats.push('endurance');
      else feats.push('toughness');
    }
    if (r === 3) feats.push('improved_initiative');
    if (r === 6) feats.push('blind_fight');
    state = mustLevelUp(state, playerId, {
      classId: 'righteous_cohort_of_kiri_jolith',
      selectedFeats: feats,
      addedSkillRanks: { diplomacy: 1 },
      advancedSpellcastingClassIds: ['cleric'],
      ...(isAsiLvl ? { abilityScoreIncrease: 'wis' } : {})
    });
  }

  return { state, playerId };
}

describe('Phase 51 — Phase C (M195 / M195.1): Rule #22 Live-Pipeline Classes, ACFs, Domain Trades, Smite, Channel Spell, Auras & Remi Harrier', () => {
  test('1. Lightbringer ACF (Undead Intuition + Destroy Undead), L1-only OC Combat Feats, Coexisting Turning Pools, HUD Hotbar Fuel & Burst', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    let state = buildGameState(campaign);
    const built = buildTrielViaRealLevelUps(state, { ocLevels: 3, kotrLevels: 6 });
    state = built.state;
    const playerId = built.playerId;

    const dnd = getDnD35EntityData(state, playerId);
    expect(dnd.activeClassFeatures).toContain('destroy_undead');
    expect(dnd.activeClassFeatures).toContain('undead_intuition');
    expect(dnd.activeClassFeatures).not.toContain('turn_or_rebuke_undead');
    expect(dnd.activeClassFeatures).not.toContain('kotr_aura_of_courage');
    expect(dnd.scalingPools?.['turn_undead_effective_level']).toBe(11);
    expect(dnd.domains).toContain('sun');
    expect(dnd.domains).toContain('war');
    expect(dnd.domains).toContain('healing');
    expect(dnd.domains).not.toContain('law');
    expect(dnd.feats).toContain('law_devotion');
    expect(dnd.feats).toContain('diehard');
    expect(dnd.feats).toContain('enduring_life'); // KotR L5 bypasses Endurance prerequisite!

    // Verify Undead Intuition grants Search, Knowledge (religion), Spot, Listen, Sense Motive insight bonus vs undead
    const dagVsUndead = evaluateDnD35eEntityDAG(state, playerId, { targetTags: ['type:undead'] })!;
    const searchMod = dagVsUndead.statModifiers?.find((m) => m.targetStat === 'skill:search' && m.sourceId.includes('undead_intuition'));
    const knowMod = dagVsUndead.statModifiers?.find((m) => m.targetStat === 'skill:knowledge_religion' && m.sourceId.includes('undead_intuition'));
    expect(searchMod?.value).toBe(1); // Cleric 4 -> +1 tier
    expect(knowMod?.value).toBe(1);

    // Verify L1-only Combat Feats guard: advancing to Ordained Champion 4 MUST reject trading Sun domain power!
    const exploitAttempt = applyLevelUpToActor(state, playerId, {
      classId: 'ordained_champion',
      tradedDomainPowers: ['sun'],
      selectedFeats: ['dodge'],
      addedSkillRanks: { concentration: 1 }
    });
    expect(exploitAttempt.success).toBe(false);
    expect(exploitAttempt.errorReason).toContain('max allowed is 0');

    // Equip Nightstick, Reliquary Holy Symbol, Longsword, and Heavy Steel Shield via real equipment pipeline
    state = giveAndEquipItem(state, playerId, 'nightstick').state;
    state = giveAndEquipItem(state, playerId, 'reliquary_holy_symbol').state;
    state = giveAndEquipItem(state, playerId, 'longsword').state;
    state = giveAndEquipItem(state, playerId, 'heavy_steel_shield').state;

    const sys = getDnD35SystemContent(state.campaign)!;
    state = syncActorResourcePoolsComponent(state, playerId, getDnD35EntityData(state, playerId), sys);
    state = refreshResourcePools(state, playerId, 'rest_8h');
    const poolsMatching = getComponent(state, playerId, ComponentType.ResourcePool) as ResourcePoolComponent;
    // 3 base + 4 CHA (18) + 4 Extra Turning + 4 Nightstick + 2 Reliquary (Know Religion 5+ & Divine Metamagic) = 17 each!
    expect(poolsMatching.pools['destroy_undead']?.max).toBe(17);
    expect(poolsMatching.pools['turn_undead']?.max).toBe(17);

    // Verify LIVE HUD Hotbar projects ordained_smite (fueled by TU, NOT hidden!), divine_bulwark (unlimited, NO 99/99!), and channel_spell
    const hotbar = buildActorHotbarSlots(getDnD35EntityData(state, playerId), state, playerId, poolsMatching);
    const smiteSlot = hotbar.find((s) => s.actionPayload?.kind === 'ability' && s.actionPayload.id === 'ordained_smite');
    expect(smiteSlot).toBeDefined();
    expect(smiteSlot?.isDisabled).toBe(false);
    expect(smiteSlot?.label).toContain('(34)');

    const bulwarkSlot = hotbar.find((s) => s.actionPayload?.kind === 'ability' && s.actionPayload.id === 'divine_bulwark');
    expect(bulwarkSlot).toBeDefined();
    expect(bulwarkSlot?.label).not.toContain('99');
    expect(bulwarkSlot?.isDisabled).toBe(false);

    const channelSlot = hotbar.find((s) => s.actionPayload?.kind === 'ability' && s.actionPayload.id === 'channel_spell');
    expect(channelSlot).toBeDefined();

    // Verify single_designated_pool distribution puts boosts only into turn_undead
    state = {
      ...state,
      campaign: {
        ...state.campaign,
        rules: {
          ...state.campaign.rules,
          rulesetOptions: {
            ...resolveDnD35eRulesetOptions(state.campaign),
            turningPoolBoostDistribution: 'single_designated_pool'
          }
        }
      }
    };
    state = syncActorResourcePoolsComponent(state, playerId, getDnD35EntityData(state, playerId), sys);
    const poolsSingle = getComponent(state, playerId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(poolsSingle.pools['turn_undead']?.max).toBe(17);
    expect(poolsSingle.pools['destroy_undead']?.max).toBe(7);

    // Restore per_matching_pool & test Destroy Undead 11d6 burst against incorporeal undead with Turn Resistance 2
    state = {
      ...state,
      campaign: {
        ...state.campaign,
        rules: {
          ...state.campaign.rules,
          rulesetOptions: {
            ...resolveDnD35eRulesetOptions(state.campaign),
            turningPoolBoostDistribution: 'per_matching_pool'
          }
        }
      }
    };
    state = syncActorResourcePoolsComponent(state, playerId, getDnD35EntityData(state, playerId), sys);

    const playerPos = getComponent(state, playerId, ComponentType.Position) as PositionComponent;
    const ghostTile = findOpenNeighborTile(state, playerPos);
    const ghostSpawn = spawnEnemyOrAllyActor(state, {
      name: 'Wraith Specter',
      x: ghostTile.x,
      y: ghostTile.y,
      factionId: 'monster',
      hp: 120,
      maxHp: 120,
      dndData: {
        creatureType: 'undead',
        subtypes: ['incorporeal'],
        abilityScores: {
          str: { base: null, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          dex: { base: 16, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          con: { base: null, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          int: { base: 12, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          wis: { base: 14, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          cha: { base: 14, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 }
        },
        statModifiers: [
          {
            targetStat: 'turn_resistance',
            value: 2,
            bonusType: 'untyped',
            sourceId: 'turn_res_test',
            sourcePath: 'trait:turn_resistance',
            origin: 'ex'
          }
        ]
      }
    });
    state = ghostSpawn.state;

    const burstRes = executeDnD35eResourcePoolAbility(state, playerId, 'destroy_undead', { forcedSaveRoll: 2 });
    expect(burstRes.success).toBe(true);
    const ghostAfter = getComponent(burstRes.state, ghostSpawn.id, ComponentType.Fighter) as FighterComponent;
    expect(ghostAfter.hp).toBeLessThanOrEqual(111);
  }, 15_000);

  test('2. Overwhelming Attack Monk (UA p. 52), Strict vs Relaxed Domain Trades & Righteous Cohort of Kiri-Jolith L1–L10 Canonical RAW', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    let state = buildGameState(campaign);

    // A. Overwhelming Attack Monk 1..6 via real creation + level-up
    const monkCreated = createRealPlayerEntity(state);
    state = applyCharacterCreationToPlayer(monkCreated.state, monkCreated.playerId, {
      name: 'Kensei',
      raceId: 'human',
      alignment: 'LN',
      classId: 'monk',
      abilityMethod: 'point_buy',
      pointBuyBudget: 28,
      baseAbilityScores: { str: 14, dex: 14, con: 12, int: 10, wis: 14, cha: 10 },
      domains: [],
      selectedAcfs: ['monk_overwhelming_attack'],
      selectedFeats: ['improved_initiative', 'weapon_focus:unarmed_strike'],
      skillRanks: { tumble: 4, jump: 4, concentration: 4, listen: 4 },
      knownSpells: []
    });
    const monkId = monkCreated.playerId;
    for (let lvl = 2; lvl <= 6; lvl++) {
      state = mustLevelUp(state, monkId, {
        classId: 'monk',
        selectedFeats: lvl === 3 || lvl === 6 ? ['toughness'] : [],
        addedSkillRanks: { tumble: 1, jump: 1 }
      });
    }
    const monkDnd = getDnD35EntityData(state, monkId);
    expect(monkDnd.feats).toContain('power_attack');
    expect(monkDnd.feats).toContain('improved_bull_rush');
    expect(monkDnd.feats).toContain('improved_overrun');
    const monkDag = evaluateDnD35eEntityDAG(state, monkId, { targetTags: ['status:demoralized'] })!;
    expect(monkDag.statModifiers?.some((m) => m.targetStat === 'str_check' && m.value === 4)).toBe(true);
    expect(monkDag.statModifiers?.some((m) => m.targetStat === 'bull_rush' && m.value === 4)).toBe(true);
    expect(monkDag.statModifiers?.some((m) => m.targetStat === 'overrun' && m.value === 4)).toBe(true);

    // B. Strict RAW vs allowRelaxedDomainTradeOrder
    let stateTrade = buildGameState(campaign);
    const cCreated = createRealPlayerEntity(stateTrade);
    stateTrade = applyCharacterCreationToPlayer(
      cCreated.state,
      cCreated.playerId,
      buildClericLightbringerDraft({ domains: ['war', 'law'] })
    );
    const tradeActorId = cCreated.playerId;
    for (let lvl = 2; lvl <= 4; lvl++) {
      stateTrade = mustLevelUp(stateTrade, tradeActorId, {
        classId: 'cleric',
        selectedFeats: lvl === 3 ? ['power_attack'] : [],
        addedSkillRanks: { knowledge_religion: 1, diplomacy: 1 }
      });
    }
    // Prerequisite gate check: Cleric 4 (BAB +3, no Diehard) MUST be rejected by Righteous Cohort!
    const rcEarlyAttempt = applyLevelUpToActor(stateTrade, tradeActorId, {
      classId: 'righteous_cohort_of_kiri_jolith',
      selectedFeats: [],
      addedSkillRanks: {}
    });
    expect(rcEarlyAttempt.success).toBe(false);

    // Strict RAW: trading 'law' power AND trading 'law' for Law Devotion fails when allowRelaxedDomainTradeOrder is false
    const strictReject = applyLevelUpToActor(stateTrade, tradeActorId, {
      classId: 'ordained_champion',
      tradedDomainPowers: ['law'],
      selectedFeats: ['parrying_shield'],
      tradedDomainsForDevotion: [{ domainId: 'law', devotionFeatId: 'law_devotion' }],
      addedSkillRanks: {}
    });
    expect(strictReject.success).toBe(false);

    // Relaxed option allows it
    const relaxedState: GameState = {
      ...stateTrade,
      campaign: {
        ...stateTrade.campaign,
        rules: {
          ...stateTrade.campaign.rules,
          rulesetOptions: {
            ...resolveDnD35eRulesetOptions(stateTrade.campaign),
            allowRelaxedDomainTradeOrder: true
          }
        }
      }
    };
    const relaxedOk = applyLevelUpToActor(relaxedState, tradeActorId, {
      classId: 'ordained_champion',
      tradedDomainPowers: ['law'],
      selectedFeats: ['parrying_shield'],
      tradedDomainsForDevotion: [{ domainId: 'law', devotionFeatId: 'law_devotion' }],
      addedSkillRanks: {}
    });
    expect(relaxedOk.success).toBe(true);

    // C. Righteous Cohort of Kiri-Jolith L1..L10 built level-by-level via Cleric 4 -> OC 2 -> RC 1..10
    const rcBuilt = buildTrielViaRealLevelUps(buildGameState(campaign), { ocLevels: 2, kotrLevels: 0, rcLevels: 10 });
    let rcState = rcBuilt.state;
    const rcId = rcBuilt.playerId;
    const rcDnd = getDnD35EntityData(rcState, rcId);
    const sys = getDnD35SystemContent(rcState.campaign)!;
    const rcDef = sys.classes['righteous_cohort_of_kiri_jolith']!;
    expect(rcDef.hitDieSides).toBe(10);
    expect(rcDef.progression.find((p) => p.level === 3)?.bonusFeatSlot).toBe(true);
    expect(rcDef.progression.find((p) => p.level === 6)?.bonusFeatSlot).toBe(true);
    expect(rcDef.progression.find((p) => p.level === 9)?.bonusFeatSlot).toBeUndefined();
    expect(rcDnd.feats).toContain('improved_initiative'); // L3 Fighter Bonus Feat
    expect(rcDnd.feats).toContain('blind_fight'); // L6 Fighter Bonus Feat

    const rcPools = getComponent(rcState, rcId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(rcPools.pools['rallying_cry']?.max).toBe(3); // L8+ = 3/day
    expect(rcPools.pools['second_wind']?.max).toBe(1); // L6 = 1/encounter

    // Spawn an ally designated leader within 30 ft + test Empower Leader (+5 morale at L10), Aura of Discipline (+4 morale at L7+), Rallying Cry (60 ft, +1 atk & +5 ft speed), Second Wind, and Unswerving Honor (SR vs chaotic)!
    const rcPos = getComponent(rcState, rcId, ComponentType.Position) as PositionComponent;
    const allyTile = findOpenNeighborTile(rcState, rcPos);
    const leaderSpawn = spawnEnemyOrAllyActor(rcState, {
      name: 'Knight Commander',
      x: allyTile.x,
      y: allyTile.y,
      factionId: 'player',
      hp: 90,
      maxHp: 90,
      dndData: {
        alignment: 'LG',
        tracks: [
          {
            trackId: 'fighter',
            levels: 10,
            hitDieSides: 10,
            babCurve: 'full',
            fortCurve: 'good',
            refCurve: 'poor',
            willCurve: 'poor',
            skillPointsPerLevel: 2
          }
        ]
      }
    });
    rcState = giveAndEquipItem(leaderSpawn.state, leaderSpawn.id, 'longsword').state;
    const leaderId = leaderSpawn.id;
    // Designate leader on Righteous Cohort
    rcState = setDnD35EntityData(rcState, rcId, { ...getDnD35EntityData(rcState, rcId), designatedLeaderEntityId: leaderId });

    const leaderDagBaseline = evaluateDnD35eEntityDAG(rcState, leaderId, { effectTags: ['fear'] })!;
    // Leader receives Empower Leader (+5 morale Will, +5 morale weapon damage, +5 morale Diplomacy) — non-stacking with Aura of Discipline (+4 morale) -> max morale is +5!
    const leaderWillMorale = leaderDagBaseline.statModifiers?.filter(
      (m) => (m.targetStat === 'will' || m.targetStat === 'saves') && m.bonusType === 'morale'
    );
    expect(leaderWillMorale?.some((m) => m.value === 5)).toBe(true);
    expect(leaderDagBaseline.attackRoutine.strikes[0]!.flatDamageBonus).toBeGreaterThanOrEqual(5);
    expect(
      leaderDagBaseline.statModifiers?.some(
        (m) => m.targetStat === 'skill:diplomacy' && m.value === 5 && m.bonusType === 'morale'
      )
    ).toBe(true);

    // Self does NOT receive Empower Leader (includeSelf: false), but DOES receive Greater Aura of Discipline (+4 morale) and Unswerving Honor (`immunity:mind_affecting` + SR 23 at CL 16 vs chaotic!)
    const selfDagVsChaotic = evaluateDnD35eEntityDAG(rcState, rcId, { targetTags: ['alignment:chaotic'] })!;
    expect(selfDagVsChaotic.selfTags).toContain('immunity:mind_affecting');
    expect(selfDagVsChaotic.statModifiers?.some((m) => m.targetStat === 'spell_resistance' && m.value === 23)).toBe(true);
    expect(selfDagVsChaotic.statModifiers?.some((m) => m.sourceId.includes('empower_leader'))).toBe(false);

    // Rallying Cry (60 ft, +1 morale attack + +5 ft land_speed)
    const cryRes = executeDnD35eResourcePoolAbility(rcState, rcId, 'rallying_cry');
    expect(cryRes.success).toBe(true);
    const leaderAfterCry = evaluateDnD35eEntityDAG(cryRes.state, leaderId)!;
    expect(leaderAfterCry.statModifiers?.some((m) => m.targetStat === 'land_speed' && m.value === 5)).toBe(true);

    // Second Wind (Free action, heals Character Level = 16 HP)
    const rcFighter = getComponent(cryRes.state, rcId, ComponentType.Fighter) as FighterComponent;
    rcState = addComponent(cryRes.state, rcId, { ...rcFighter, hp: rcFighter.maxHp - 30 });
    const swRes = executeDnD35eResourcePoolAbility(rcState, rcId, 'second_wind');
    expect(swRes.success).toBe(true);
    expect((getComponent(swRes.state, rcId, ComponentType.Fighter) as FighterComponent).hp).toBe(rcFighter.maxHp - 14);
  });

  test('3. Law Devotion (HUD Fuel Enable + L15 Matrix), Parrying Shield, Enduring Life (World Hour Expiry), Lasting Life, Holy Warrior (Su) vs Holy Warrior [Reserve] & War Caster / Rapid Spontaneous', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    // Build real Level 15 character: Cleric 4 -> Ordained Champion 5 -> Knight of the Raven 6 (gains Holy Warrior Reserve at L9, OC L4 Rapid Spontaneous, OC L5 Holy Warrior Su + War Caster, KotR L5 Enduring Life, L15 Endurance!)
    // Take 2 more KotR levels (total L17, KotR 8) so KotR L8 grants Lasting Life cleanly!
    const built = buildTrielViaRealLevelUps(
      { ...buildGameState(campaign), engineMode: EngineMode.TurnBased },
      { ocLevels: 5, kotrLevels: 8 }
    );
    let state = built.state;
    const actorId = built.playerId;

    // Equip real Longsword + +2 Heavy Steel Shield
    state = giveAndEquipItem(state, actorId, 'longsword').state;
    const shieldEq = giveAndEquipItem(state, actorId, 'heavy_steel_shield');
    state = shieldEq.state;
    const shieldItem = getComponent(state, shieldEq.itemEntityId, ComponentType.Item) as ItemComponent;
    state = addComponent(state, shieldEq.itemEntityId, { ...shieldItem, enhancementBonus: 2 });

    // 1. Parrying Shield: Touch AC includes shield (+2) + shield enhancement (+2) = +4!
    const dagBase = evaluateDnD35eEntityDAG(state, actorId)!;
    const touchWithShield = dagBase.dagResult.acBreakdown.touchAC;
    expect(touchWithShield).toBeGreaterThanOrEqual(15); // 10 + 1 DEX + 4 Shield (+2 base +2 enh)

    // 2. Law Devotion: Activate Swift (+7 sacred at L17), verify Attack <-> AC stance swap, verify hotbar stays enabled at 0/1 when TU >= 3, and burn 3 TU!
    state = setDnD35EntityData(state, actorId, {
      ...getDnD35EntityData(state, actorId),
      actionBudget: createRoundActionBudget({ dexModifier: 1, hasCombatReflexes: false })
    });
    const lawAct1 = executeDnD35eResourcePoolAbility(state, actorId, 'law_devotion');
    expect(lawAct1.success).toBe(true);
    state = lawAct1.state;

    const sys3 = getDnD35SystemContent(state.campaign)!;
    const doctrine3 = getComponent(state, actorId, ComponentType.TacticalDoctrine) as
      | TacticalDoctrineComponent
      | undefined;
    const stances = buildActorStanceModes(
      getDnD35EntityData(state, actorId),
      15,
      doctrine3,
      undefined,
      sys3.feats,
      undefined,
      sys3.classes,
      false
    );
    expect(stances.some((s) => s.groupId === 'law_devotion_allocation' && s.id === 'ac')).toBe(true);
    expect(stances.some((s) => s.groupId === 'law_devotion_allocation' && s.id === 'attack')).toBe(true);
    const dagAcMode = evaluateDnD35eEntityDAG(state, actorId)!;
    expect(dagAcMode.dagResult.acBreakdown.fullAC).toBe(dagBase.dagResult.acBreakdown.fullAC + 7);

    // Live hotbar check on a real Cleric 4 / Ordained Champion 1 (who just traded Law Domain -> Law Devotion and fits inside the 12-slot hotbar):
    // at 0/1 Law Devotion uses, MUST STILL BE ENABLED while Turn/Destroy Undead has >= 3 uses!
    const clericOc1 = buildTrielViaRealLevelUps(
      { ...buildGameState(campaign), engineMode: EngineMode.TurnBased },
      { ocLevels: 1, kotrLevels: 0 }
    );
    const c4Act = executeDnD35eResourcePoolAbility(clericOc1.state, clericOc1.playerId, 'law_devotion');
    expect(c4Act.success).toBe(true);
    const c4Pools = getComponent(c4Act.state, clericOc1.playerId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(c4Pools.pools['law_devotion']?.current).toBe(0);
    const hotbarAtZero = buildActorHotbarSlots(
      getDnD35EntityData(c4Act.state, clericOc1.playerId),
      c4Act.state,
      clericOc1.playerId,
      c4Pools
    );
    const lawSlot = hotbarAtZero.find((s) => s.actionPayload?.kind === 'ability' && s.actionPayload.id === 'law_devotion');
    expect(lawSlot).toBeDefined();
    expect(lawSlot?.isDisabled).toBe(false);

    // Also confirm our L17 actor's Law Devotion pool is at 0/1 and retains fuelPoolTag metadata for Turn Undead
    const poolsAfter1 = getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(poolsAfter1.pools['law_devotion']?.current).toBe(0);
    expect(poolsAfter1.pools['law_devotion']?.fuelPoolTag).toBe('pool:turn_undead_equivalent');
    expect(poolsAfter1.pools['law_devotion']?.fuelPoolCost).toBe(3);

    // Reallocate to Attack via Console stance system
    const currentDoctrine = getComponent(state, actorId, ComponentType.TacticalDoctrine) as
      | TacticalDoctrineComponent
      | undefined;
    state = addComponent(
      state,
      actorId,
      toggleConsoleStanceGroup(currentDoctrine, 'law_devotion_allocation', 'attack', false)
    );
    const dagAtkMode = evaluateDnD35eEntityDAG(state, actorId)!;
    expect(dagAtkMode.dagResult.acBreakdown.fullAC).toBe(dagBase.dagResult.acBreakdown.fullAC);
    expect(dagAtkMode.dagResult.attackBonus).toBe(dagBase.dagResult.attackBonus + 7);

    // Second Law Devotion activation spends 3 Turn Undead equivalent uses
    const tuBefore2 =
      (getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent).pools['turn_undead']!.current;
    state = setDnD35EntityData(state, actorId, {
      ...getDnD35EntityData(state, actorId),
      actionBudget: createRoundActionBudget({ dexModifier: 1, hasCombatReflexes: false })
    });
    const lawAct2 = executeDnD35eResourcePoolAbility(state, actorId, 'law_devotion', { preferredPoolId: 'turn_undead' });
    expect(lawAct2.success).toBe(true);
    const tuAfter2 =
      (getComponent(lawAct2.state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent).pools['turn_undead']!.current;
    expect(tuBefore2 - tuAfter2).toBe(3);
    state = lawAct2.state;

    // 3. Enduring Life (CON 14 -> +2 -> 20 rounds grace) + World Hour Expiry + Lasting Life Will Save Shedding!
    const hpBeforeNeg = (getComponent(state, actorId, ComponentType.Fighter) as FighterComponent).maxHp;
    state = applyNegativeLevelsToActor(state, actorId, 2);
    expect(getDnD35EntityData(state, actorId).negativeLevelGraceUntilTurn).toBe(state.globalTurn + 20);
    expect((getComponent(state, actorId, ComponentType.Fighter) as FighterComponent).maxHp).toBe(hpBeforeNeg);

    // Advance clock past grace window and trigger live `onDnD35eWorldHourElapsed` (NOT turn start!)
    state = onDnD35eWorldHourElapsed({ ...state, globalTurn: state.globalTurn + 600 }, 1);
    expect(getDnD35EntityData(state, actorId).negativeLevelGraceUntilTurn).toBeUndefined();
    expect((getComponent(state, actorId, ComponentType.Fighter) as FighterComponent).maxHp).toBe(hpBeforeNeg - 10);

    // Lasting Life (KotR L8 bonus feat): Standard-action Will save sheds 1 negative level!
    state = setDnD35EntityData(state, actorId, {
      ...getDnD35EntityData(state, actorId),
      actionBudget: createRoundActionBudget({ dexModifier: 1, hasCombatReflexes: false })
    });
    const shedRes = executeDnD35eResourcePoolAbility(state, actorId, 'lasting_life_shed', { forcedSaveRoll: 15 });
    expect(shedRes.success).toBe(true);
    expect(getDnD35EntityData(shedRes.state, actorId).negativeLevels).toBe(1);
    state = shedRes.state;

    // 4. Ordained Champion L5 Holy Warrior (Su) (Swift + 1 TU -> 5 rounds WIS replaces STR on melee attack & damage)
    // vs Holy Warrior [Reserve] feat (spontaneous War domain casting grants live strike_damage WITHOUT memorizing a War spell!)
    const curDnd = getDnD35EntityData(state, actorId);
    const clericBook = curDnd.spellbooksByClass!['cleric']!;
    // Prepare NON-War spells only (`bless` L1 and `cure_critical_wounds` L4) — NO War domain spell memorized!
    state = setDnD35EntityData(state, actorId, {
      ...curDnd,
      actionBudget: createRoundActionBudget({ dexModifier: 1, hasCombatReflexes: false }),
      spellbooksByClass: {
        ...curDnd.spellbooksByClass,
        cleric: {
          ...clericBook,
          preparedSlots: [
            { slotId: 'c_1_0', spellLevel: 1, slotKind: 'general', preparedSpellId: 'bless', expended: false },
            { slotId: 'c_4_0', spellLevel: 4, slotKind: 'general', preparedSpellId: 'cure_critical_wounds', expended: false }
          ]
        }
      }
    });

    const beforeHolySuDag = evaluateDnD35eEntityDAG(state, actorId)!;
    const strikeBefore = beforeHolySuDag.attackRoutine.strikes[0]!;
    // Holy Warrior [Reserve] feat is ALREADY active in live attackRoutine (spontaneous War conversion of L4 general slot -> +4!)
    expect(strikeBefore.flatDamageBonus).toBeGreaterThanOrEqual(4);
    expect(strikeBefore.strDamageBonus).toBe(2); // STR 14 -> +2

    // Activate Ordained Champion L5 Holy Warrior (Su): Swift + 1 TU -> WIS (+6 from 22) replaces STR (+2)
    const hwSuRes = executeDnD35eResourcePoolAbility(state, actorId, 'oc_holy_warrior');
    expect(hwSuRes.success).toBe(true);
    state = hwSuRes.state;
    const afterHolySuDag = evaluateDnD35eEntityDAG(state, actorId)!;
    const strikeAfter = afterHolySuDag.attackRoutine.strikes[0]!;
    expect(strikeAfter.strDamageBonus).toBe(afterHolySuDag.dagResult.effectiveAbilityModifiers.wis);
    expect(strikeAfter.attackBonus - strikeBefore.attackBonus).toBe(
      afterHolySuDag.dagResult.effectiveAbilityModifiers.wis - 2
    );

    // 5. Ordained Champion L4 Rapid Spontaneous Casting (Standard -> Swift, metamagic time bypass) + L5 War Caster (+2 CL on War domain spells!)
    const sys = getDnD35SystemContent(state.campaign)!;
    const baseCl = getDnD35EntityData(state, actorId).spellbooksByClass!['cleric']!.effectiveCasterLevel;
    const magicWpnSpell = sys.spells['magic_weapon']!;
    const blessSpell = sys.spells['bless']!;
    const effectiveClWar = resolveSpellEffectiveCasterLevel(magicWpnSpell, baseCl, afterHolySuDag.statModifiers ?? [], {
      casterSelfTags: afterHolySuDag.selfTags,
      actorTotalHd: 17
    });
    const effectiveClNonWar = resolveSpellEffectiveCasterLevel(blessSpell, baseCl, afterHolySuDag.statModifiers ?? [], {
      casterSelfTags: afterHolySuDag.selfTags,
      actorTotalHd: 17
    });
    expect(effectiveClWar - effectiveClNonWar).toBe(2);

    state = setDnD35EntityData(state, actorId, {
      ...getDnD35EntityData(state, actorId),
      actionBudget: createRoundActionBudget({ dexModifier: 1, hasCombatReflexes: false })
    });
    const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent;
    const rapidCast = executeDnD35eSpellCast(state, actorId, { x: actorPos.x, y: actorPos.y }, {
      classId: 'cleric',
      spellId: 'bless',
      slotId: 'c_1_0',
      convertedSpellId: 'magic_weapon'
    });
    expect(rapidCast.success).toBe(true);
    const budgetAfterRapid = getDnD35EntityData(rapidCast.state, actorId).actionBudget!;
    expect(budgetAfterRapid.swiftRemaining).toBe(0);
    expect(budgetAfterRapid.standardRemaining).toBe(1);
  });

  test('4. Live Channel Spell (SubTargetPickerModal -> Hit Discharge -> Dispel Magic), Smite Undead, Divine Bulwark, Fist of the Gods, Light Focus 2x & Burst of Vitality', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const built = buildTrielViaRealLevelUps(
      { ...buildGameState(campaign), engineMode: EngineMode.TurnBased },
      { ocLevels: 4, kotrLevels: 10 }
    );
    let state = built.state;
    const actorId = built.playerId;

    const eqWpn = giveAndEquipItem(state, actorId, 'longsword');
    state = eqWpn.state;
    const primaryMeleeId = findPrimaryMeleeWeaponEntityId(state, actorId) ?? eqWpn.itemEntityId;

    // Prepare real spells in Cleric spellbook (cure_light_wounds x2, daylight, flame_strike, bless)
    const curDnd = getDnD35EntityData(state, actorId);
    const clericBook = curDnd.spellbooksByClass!['cleric']!;
    state = setDnD35EntityData(state, actorId, {
      ...curDnd,
      actionBudget: createRoundActionBudget({ dexModifier: 1, hasCombatReflexes: false }),
      spellbooksByClass: {
        ...curDnd.spellbooksByClass,
        cleric: {
          ...clericBook,
          preparedSlots: [
            { slotId: 'c_1_0', spellLevel: 1, slotKind: 'general', preparedSpellId: 'cure_light_wounds', expended: false },
            { slotId: 'c_1_1', spellLevel: 1, slotKind: 'general', preparedSpellId: 'cure_light_wounds', expended: false },
            { slotId: 'c_3_0', spellLevel: 3, slotKind: 'general', preparedSpellId: 'daylight', expended: false },
            { slotId: 'c_4_0', spellLevel: 4, slotKind: 'general', preparedSpellId: 'cure_critical_wounds', expended: false },
            { slotId: 'c_5_0', spellLevel: 5, slotKind: 'general', preparedSpellId: 'flame_strike', expended: false }
          ]
        }
      }
    });

    // 1. Live Channel Spell flow via `dnd35eRulesetContract.resolveUseAbility('channel_spell')` -> `SubTargetPickerModal` -> `resolveAimedAction`!
    const openPicker = dnd35eRulesetContract.resolveUseAbility!(state, {
      type: IntentType.UseAbility,
      entityId: actorId,
      effectId: 'channel_spell'
    });
    expect(openPicker?.success).toBe(true);
    expect(openPicker?.state.pendingSubTargetSelection).toBeDefined();
    const clwCandidate = openPicker!.state.pendingSubTargetSelection!.candidates.find(
      (c) => c.ref.kind === 'spell_choice' && c.ref.spellId === 'cure_light_wounds'
    );
    expect(clwCandidate).toBeDefined();

    const armedTargeting = confirmPendingSubTargetSelection(openPicker!.state, clwCandidate!);
    const channelAimed = dnd35eRulesetContract.resolveAimedAction!(
      armedTargeting,
      actorId,
      { x: armedTargeting.targetingMode!.x, y: armedTargeting.targetingMode!.y },
      armedTargeting.targetingMode!.context!
    );
    expect(channelAimed.success).toBe(true);
    state = channelAimed.state;
    const wpnChanneled = getComponent(state, primaryMeleeId, ComponentType.Item) as ItemComponent;
    expect(wpnChanneled.itemOverlays?.[0]?.storedSpellPayload?.spellId).toBe('cure_light_wounds');
    expect(wpnChanneled.itemOverlays?.[0]?.sourcePath.startsWith('spell:channel_spell/')).toBe(true);
    expect(getDnD35EntityData(state, actorId).actionBudget?.moveRemaining).toBe(0);

    // 2. Verify Dispel Magic strips weapon-channeled spell (`spell:channel_spell/...`)!
    const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent;
    const dispellerTile = findOpenNeighborTile(state, actorPos);
    const dispeller = spawnEnemyOrAllyActor(state, {
      name: 'Archmage Dispeller',
      x: dispellerTile.x,
      y: dispellerTile.y,
      factionId: 'monster',
      dndData: {
        tracks: [
          {
            trackId: 'wizard',
            levels: 20,
            hitDieSides: 4,
            babCurve: 'half',
            fortCurve: 'poor',
            refCurve: 'poor',
            willCurve: 'good',
            skillPointsPerLevel: 2
          }
        ],
        abilityScores: {
          str: { base: 10, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          dex: { base: 12, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          con: { base: 12, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          int: { base: 24, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          wis: { base: 12, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          cha: { base: 12, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 }
        },
        skillRanks: { concentration: 23 },
        spellbooksByClass: {
          wizard: {
            classId: 'wizard',
            castingMode: 'prepared',
            castingTradition: 'arcane',
            governingAbility: 'int',
            effectiveCasterLevel: 20,
            knownSpellIds: ['greater_dispel_magic'],
            preparedSpellIds: ['greater_dispel_magic'],
            preparedSlots: [
              { slotId: 'w_6_0', spellLevel: 6, slotKind: 'general', preparedSpellId: 'greater_dispel_magic', expended: false },
              { slotId: 'w_6_1', spellLevel: 6, slotKind: 'general', preparedSpellId: 'greater_dispel_magic', expended: false },
              { slotId: 'w_6_2', spellLevel: 6, slotKind: 'general', preparedSpellId: 'greater_dispel_magic', expended: false }
            ],
            spellsPerDay: { '6': 3 },
            spontaneousSlotsUsedByLevel: {}
          }
        }
      }
    });
    state = dispeller.state;
    // With CL 20 Greater Dispel Magic (+20) vs channeled spell CL (DC 11 + CL), cast up to 3 prepared slots until a dispel check beats the DC (avoids nat-1 RNG flake)
    let dispelState = state;
    let stripped = false;
    for (const slotId of ['w_6_0', 'w_6_1', 'w_6_2']) {
      dispelState = setDnD35EntityData(dispelState, dispeller.id, {
        ...getDnD35EntityData(dispelState, dispeller.id),
        actionBudget: createRoundActionBudget({ dexModifier: 1, hasCombatReflexes: false })
      });
      const dispelRes = executeDnD35eSpellCast(dispelState, dispeller.id, { x: actorPos.x, y: actorPos.y }, {
        classId: 'wizard',
        spellId: 'greater_dispel_magic',
        slotId
      });
      expect(dispelRes.success).toBe(true);
      dispelState = dispelRes.state;
      const wpnCheck = getComponent(dispelState, primaryMeleeId, ComponentType.Item) as ItemComponent;
      if ((wpnCheck.itemOverlays ?? []).length === 0) {
        stripped = true;
        break;
      }
    }
    expect(stripped).toBe(true);
    state = dispelState;

    // 3. Re-channel via direct `channel_spell:cleric:cure_light_wounds:c_1_1` + arm KotR Smite Undead + nat-20 unconfirmed double damage & discharge on hit!
    state = setDnD35EntityData(state, actorId, {
      ...getDnD35EntityData(state, actorId),
      actionBudget: createRoundActionBudget({ dexModifier: 1, hasCombatReflexes: false })
    });
    const directChannel = dnd35eRulesetContract.resolveUseAbility!(state, {
      type: IntentType.UseAbility,
      entityId: actorId,
      effectId: 'channel_spell:cleric:cure_light_wounds:c_1_1'
    });
    expect(directChannel?.success).toBe(true);
    state = directChannel!.state;

    const smiteRes = executeDnD35eResourcePoolAbility(state, actorId, 'kotr_smite_undead');
    expect(smiteRes.success).toBe(true);
    state = smiteRes.state;

    const undeadFoe = spawnEnemyOrAllyActor(state, {
      name: 'Shadow Wraith',
      x: dispellerTile.x,
      y: dispellerTile.y,
      factionId: 'monster',
      hp: 100,
      maxHp: 100,
      dndData: {
        creatureType: 'undead',
        subtypes: ['incorporeal']
      }
    });
    state = undeadFoe.state;
    const atkEval = evaluateDnD35eEntityDAG(state, actorId)!;
    const defEval = evaluateDnD35eEntityDAG(state, undeadFoe.id)!;
    const exch = executeCombatStrikeExchange({
      state,
      attackerId: actorId,
      defenderId: undeadFoe.id,
      strike: atkEval.attackRoutine.strikes[0]!,
      strikeIndex: 0,
      totalStrikes: 1,
      defenderHpRemaining: 100,
      cleavesUsedThisTurn: 0,
      attackerData: atkEval.dndData,
      defenderData: defEval.dndData,
      attackerSelfTags: atkEval.selfTags,
      defenderSelfTags: defEval.selfTags,
      attackerEval: atkEval,
      defenderEval: defEval,
      forcedAttackRoll: 20,
      forcedConfirmRoll: 1
    });
    expect(exch.hit).toBe(true);
    expect((getComponent(exch.state, primaryMeleeId, ComponentType.Item) as ItemComponent).itemOverlays ?? []).toHaveLength(0);
    // KotR 10 Smite Undead -> +10 dmg doubled on nat-20 unconfirmed = +20 smite dmg!
    expect(getComponent(exch.state, undeadFoe.id, ComponentType.Damage)?.instances[0]?.amount ?? 0).toBeGreaterThanOrEqual(22);
    state = exch.state;

    // 4. Divine Bulwark (L4 slot -> DR 5/chaotic) + Fist of the Gods (L5 slot -> +6 melee dmg)
    state = setDnD35EntityData(state, actorId, {
      ...getDnD35EntityData(state, actorId),
      actionBudget: createRoundActionBudget({ dexModifier: 1, hasCombatReflexes: false })
    });
    const bulwarkRes = executeDnD35eResourcePoolAbility(state, actorId, 'divine_bulwark', { sacrificedSpellSlotLevel: 4 });
    expect(bulwarkRes.success).toBe(true);
    expect(resolveEffectiveDamageReduction(getDnD35EntityData(bulwarkRes.state, actorId))).toEqual({
      amount: 5,
      bypassTags: ['chaotic']
    });
    state = setDnD35EntityData(bulwarkRes.state, actorId, {
      ...getDnD35EntityData(bulwarkRes.state, actorId),
      actionBudget: createRoundActionBudget({ dexModifier: 1, hasCombatReflexes: false })
    });
    const fistRes = executeDnD35eResourcePoolAbility(state, actorId, 'fist_of_the_gods', { sacrificedSpellSlotLevel: 5 });
    expect(fistRes.success).toBe(true);
    state = fistRes.state;
    expect(
      evaluateDnD35eEntityDAG(state, actorId)!.statModifiers?.some((m) => m.targetStat === 'strike_damage' && m.value === 6)
    ).toBe(true);

    // 5. KotR L4 Light Focus 2x Illumination Radius on Daylight (60 ft -> 120 ft!)
    const lightDoc = getComponent(state, actorId, ComponentType.TacticalDoctrine) as
      | TacticalDoctrineComponent
      | undefined;
    state = addComponent(
      state,
      actorId,
      toggleConsoleStanceGroup(lightDoc, 'light_focus_mode', 'illumination_2x', false)
    );
    state = setDnD35EntityData(state, actorId, {
      ...getDnD35EntityData(state, actorId),
      actionBudget: createRoundActionBudget({ dexModifier: 1, hasCombatReflexes: false })
    });
    const daylightCast = executeDnD35eSpellCast(state, actorId, { x: actorPos.x, y: actorPos.y }, {
      classId: 'cleric',
      spellId: 'daylight',
      slotId: 'c_3_0'
    });
    expect(daylightCast.success).toBe(true);
    const daylightField = daylightCast.state.entities
      .map((e) => getComponent(daylightCast.state, e, ComponentType.Field) as FieldComponent | undefined)
      .find((f) => f?.spellId === 'daylight');
    expect(daylightField?.radiusFt).toBe(120);
    state = daylightCast.state;

    // 6. KotR L10 Burst of Vitality (Standard + 1 TU -> clears negative levels on nearby ally!)
    const allySpawn = spawnEnemyOrAllyActor(state, {
      name: 'Drained Paladin',
      x: dispellerTile.x,
      y: dispellerTile.y,
      factionId: 'player',
      hp: 80,
      maxHp: 80
    });
    state = applyNegativeLevelsToActor(allySpawn.state, allySpawn.id, 3);
    expect(getDnD35EntityData(state, allySpawn.id).negativeLevels).toBe(3);
    state = setDnD35EntityData(state, actorId, {
      ...getDnD35EntityData(state, actorId),
      actionBudget: createRoundActionBudget({ dexModifier: 1, hasCombatReflexes: false })
    });
    const bovRes = executeDnD35eResourcePoolAbility(state, actorId, 'burst_of_vitality', { forcedSaveRoll: 15 });
    expect(bovRes.success).toBe(true);
    expect(getDnD35EntityData(bovRes.state, allySpawn.id).negativeLevels).toBe(0);
  });

  test('5. Remi Built via Real KotR L1..L6 Level-Up (Zero Manual Companion Construction): Two-Pass Upgrades, No-AoO Movement, Harry/Baffle/Falter & next_dawn Respawn', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    // Build Triel strictly via real character creation + level-ups: Cleric 4 -> OC 3 -> KotR 6 (13 total HD)!
    const built = buildTrielViaRealLevelUps(
      { ...buildGameState(campaign), engineMode: EngineMode.TurnBased },
      { ocLevels: 3, kotrLevels: 6 }
    );
    let state = built.state;
    const masterId = built.playerId;

    // 1. Remi was automatically spawned AND upgraded by two-pass `level_ledger.ts` (L1 harry + trait:no_provoke_movement_aoo, L3 baffle, L5 falter)!
    const remiId = findActiveHarrierCompanion(state, masterId, DND35E_ABILITY_TAG.CompanionHarry);
    expect(remiId).toBeDefined();
    if (remiId === undefined) return;

    const remiTags = (getComponent(state, remiId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
    expect(remiTags).toContain(DND35E_TRAIT_TAG.NoProvokeMovementAoo);
    expect(remiTags).toContain(DND35E_ABILITY_TAG.CompanionHarry);
    expect(remiTags).toContain(DND35E_ABILITY_TAG.CompanionBaffle);
    expect(remiTags).toContain(DND35E_ABILITY_TAG.CompanionFalter);

    const masterFighter = getComponent(state, masterId, ComponentType.Fighter) as FighterComponent;
    const remiFighter = getComponent(state, remiId, ComponentType.Fighter) as FighterComponent;
    const remiDag = evaluateDnD35eEntityDAG(state, remiId)!;
    const masterDag = evaluateDnD35eEntityDAG(state, masterId)!;

    expect(remiDag.dndData.sizeCategory).toBe('tiny');
    expect(remiDag.dndData.creatureType).toBe('magical_beast');
    expect(remiFighter.maxHp).toBe(Math.floor(masterFighter.maxHp / 2));
    // Master is 13 total HD -> Celestial template scaled at 13 HD -> DR 10/magic, Energy Resist 10, SR min(18, 25) = 18!
    expect(remiDag.dndData.damageReduction?.amount).toBe(10);
    expect(remiDag.dndData.energyResistance?.['cold']).toBe(10);
    expect(remiDag.dndData.energyResistance?.['acid']).toBe(10);
    expect(remiDag.dndData.energyResistance?.['electricity']).toBe(10);
    expect(remiDag.dndData.spellResistance).toBe(18);
    // Remi inherits Master's base saves!
    expect(remiDag.dagResult.saves.fort).toBeGreaterThanOrEqual(masterDag.dagResult.saves.fort - 4);
    expect(remiDag.dagResult.saves.will).toBeGreaterThanOrEqual(masterDag.dagResult.saves.will - 6);

    // 2. Verify live `onDnD35eActorMovementStep` on Remi adjacent to a hostile enemy provokes ZERO AoOs!
    const masterPos = getComponent(state, masterId, ComponentType.Position) as PositionComponent;
    const foeTile = findOpenNeighborTile(state, masterPos);
    const foeSpawn = spawnEnemyOrAllyActor(state, {
      name: 'Vampire Spawn',
      x: foeTile.x,
      y: foeTile.y,
      factionId: 'monster',
      hp: 80,
      maxHp: 80
    });
    state = foeSpawn.state;
    const foeId = foeSpawn.id;
    state = setDnD35EntityData(state, foeId, {
      ...getDnD35EntityData(state, foeId),
      actionBudget: createRoundActionBudget({ dexModifier: 2, hasCombatReflexes: true })
    });
    const remiHpBeforeMove = (getComponent(state, remiId, ComponentType.Fighter) as FighterComponent).hp;
    const foeAooBeforeMove = getDnD35EntityData(state, foeId).actionBudget!.aooRemaining;
    state = onDnD35eActorMovementStep(
      state,
      remiId,
      { x: masterPos.x, y: masterPos.y },
      { x: foeTile.x, y: foeTile.y },
      { mode: 'voluntary_step', provokesAoO: true, isForced: false }
    );
    expect((getComponent(state, remiId, ComponentType.Fighter) as FighterComponent).hp).toBe(remiHpBeforeMove);
    expect(getDnD35EntityData(state, foeId).actionBudget!.aooRemaining).toBe(foeAooBeforeMove);

    // 3. Dual UX Surface: Hotbar `harrier_harry` + Right-Click `order_harry` verb
    const hotbar = buildActorHotbarSlots(getDnD35EntityData(state, masterId), state, masterId);
    expect(hotbar.some((s) => s.actionPayload?.kind === 'ability' && s.actionPayload.id === 'harrier_harry')).toBe(true);
    expect(getDnD35eValidVerbsForTarget(state, masterId, { type: 'entity', entityId: foeId })).toContain('order_harry');

    // Execute Harry (Swift, Will DC = 10 + floor(6/2) + 4 CHA = 17)
    const foeAcBefore = evaluateDnD35eEntityDAG(state, foeId)!.dagResult.acBreakdown.fullAC;
    state = setDnD35EntityData(state, masterId, {
      ...getDnD35EntityData(state, masterId),
      actionBudget: createRoundActionBudget({ dexModifier: 1, hasCombatReflexes: false })
    });
    const harryRes = executeHarrierHarryCommand(state, masterId, foeId, { forcedWillRoll: 2 });
    expect(harryRes.success).toBe(true);
    expect(harryRes.saved).toBe(false);
    state = harryRes.state;
    const foeStatuses = getComponent(state, foeId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(foeStatuses.activeEffects.some((e) => e.effectId === HARRIED_STATUS_ID)).toBe(true);
    expect(evaluateDnD35eEntityDAG(state, foeId)!.dagResult.acBreakdown.fullAC).toBe(foeAcBefore - 2);

    // 4. Baffle at opponent turn start -> 0 AoOs
    state = evaluateHarrierBaffleOnTurnStart(state, foeId, 2);
    expect(getDnD35EntityData(state, foeId).actionBudget?.aooRemaining).toBe(0);
    expect(
      (getComponent(state, foeId, ComponentType.StatusEffects) as StatusEffectsComponent).activeEffects.some(
        (e) => e.effectId === BAFFLED_STATUS_ID
      )
    ).toBe(true);

    // 5. Falter on live `onDnD35eActorMovementStep` (5-ft step provokes AoO & Remi auto-follows!)
    const destX = foeTile.x + 1;
    const destY = foeTile.y;
    state = addComponent(state, foeId, { type: ComponentType.Position, x: destX, y: destY, z: 0 });
    state = onDnD35eActorMovementStep(
      state,
      foeId,
      { x: foeTile.x, y: foeTile.y },
      { x: destX, y: destY },
      { mode: 'voluntary_step', provokesAoO: false, isForced: false }
    );
    const remiPosAfterFalter = getComponent(state, remiId, ComponentType.Position) as PositionComponent;
    expect(remiPosAfterFalter.x).toBe(destX);
    expect(remiPosAfterFalter.y).toBe(destY);

    // 6. Death & next_dawn Respawn (before dawn -> still awaiting; crossing dawn -> respawned!)
    state = addComponent(state, remiId, { ...remiFighter, hp: 0 });
    state = onDnD35eActorTurnStart(state, masterId);
    expect(getDnD35EntityData(state, masterId).companions?.[0]?.awaitingRespawnSinceDay).toBeDefined();

    // Advance 20 hours (08:00 Day 1 -> 04:00 Day 2, before 05:00 dawn) -> still awaiting!
    state = advanceWorldTimeBulk(state, 12000, masterId).state;
    expect(getDnD35EntityData(state, masterId).companions?.[0]?.awaitingRespawnSinceDay).toBeDefined();

    // Advance 4 more hours (04:00 Day 2 -> 08:00 Day 2, crosses 05:00 dawn) -> Remi respawns!
    state = advanceWorldTimeBulk(state, 2400, masterId).state;
    const remiRespawnedId = findActiveHarrierCompanion(state, masterId, DND35E_ABILITY_TAG.CompanionHarry);
    expect(remiRespawnedId).toBeDefined();
    expect(remiRespawnedId).not.toBe(remiId);
    expect(getDnD35EntityData(state, masterId).companions?.[0]?.awaitingRespawnSinceDay).toBeUndefined();
  });
});
