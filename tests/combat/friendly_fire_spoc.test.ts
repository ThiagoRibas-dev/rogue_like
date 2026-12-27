import { describe, expect, test } from 'bun:test';
import {
  AttackDeliveryKind,
  DEED_TAG_FRIENDLY_FIRE,
  DND35E_DEFAULT_FRIENDLY_FIRE_POLICY,
  FF_BARK_BETRAYAL,
  FF_BARK_NEUTRAL_HIT,
  FF_BARK_STRIKE_1,
  FF_BARK_STRIKE_2,
  FF_RELATIONSHIP_AXIS_LOYALTY,
  FF_RELATIONSHIP_AXIS_RESENTMENT,
  FF_WARNING_ASCII_BG,
  FF_WARNING_MARKER_GLYPH,
  FriendlyFireDisposition,
  FriendlyFirePolicy
} from '../../src/constants/friendly_fire.constants.ts';
import { CanonicalMentalBreakKind, CanonicalMoodTier, ThoughtSlot } from '../../src/constants/personality.constants.ts';
import { OPINION_MOD_FRIENDLY_FIRE_ID } from '../../src/constants/social.constants.ts';
import { addComponent, createEntity, getComponent, getPlayerEntityId, removeEntity } from '../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../src/core/ecs/ecs_item_promoter.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { applyIntentWithCost } from '../../src/core/loop/intent_cost_resolver.ts';
import { initRNG } from '../../src/core/rng.ts';
import { buildDefaultValueForZodSchema } from '../../src/rendering/ui/editor/forms/zod_form_helpers.ts';
import { buildTacticalViewportData } from '../../src/rendering/tactical_snapshot.ts';
import { buildViewportSnapshot } from '../../src/rendering/viewport_snapshot.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import {
  applyCharacterCreationToPlayer,
  applyLevelUpToActor,
  type CharacterCreationDraft
} from '../../src/rulesets/dnd35e/character_builder.ts';
import { executeDragonBreathWeaponMode } from '../../src/rulesets/dnd35e/combat/breath_weapon_resolver.ts';
import { resolveOnDropCleaveFollowup } from '../../src/rulesets/dnd35e/combat/combat_exchange_phases.ts';
import { evaluateDnD35eNpcFriendlyFireInfightingChance } from '../../src/rulesets/dnd35e/combat/npc_infighting_matrix.ts';
import { executeDnD35eSpellCast, resolveDnD35eSpellItemEffect } from '../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { prepareSpellIntoSlot } from '../../src/rulesets/dnd35e/magic/spellbook_actions.ts';
import {
  buildDnD35eTargetingSpec,
  isOffensiveDnD35Spell
} from '../../src/rulesets/dnd35e/magic/target_category_filter.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { processAITurn } from '../../src/systems/ai.system.ts';
import {
  canAttackHarmTarget,
  evaluateDispositionAllowsAttack,
  evaluateTargetingModeFriendlyFire,
  isOffensiveItemEffect,
  predictFriendlyFireExposure,
  resolveActorFriendlyFireDisposition,
  resolveEffectiveFriendlyFirePolicy
} from '../../src/systems/combat/friendly_fire.ts';
import { resolveDamageAreaEffect } from '../../src/systems/effects/spatial_effects.ts';
import { buildAnatomyEquipmentSlots } from '../../src/systems/inventory/equipment_slots.ts';
import { runActorTurnStart } from '../../src/systems/lifecycle.system.ts';
import { getDirectedSocialAxes, getDirectedSocialEdge } from '../../src/systems/social/social_graph.system.ts';
import { CombatRulesConfigSchema } from '../../src/types/campaign/meta.ts';
import {
  ComponentType,
  type AIComponent,
  type AttitudeComponent,
  type ControllerLinkComponent,
  type FactionComponent,
  type FighterComponent,
  type InventoryComponent,
  type MemoryComponent,
  type StatusEffectsComponent
} from '../../src/types/components.types.ts';
import { GameEventType } from '../../src/types/events.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { processReputationOnDamageEvents } from '../../src/systems/reputation.system.ts';
import { isHostile } from '../../src/utils/faction.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function clearOtherActors(state: GameState, playerId: EntityId): GameState {
  return {
    ...state,
    entities: state.entities.filter((id) => id === playerId || getComponent(state, id, ComponentType.Actor) === undefined)
  };
}

function makeOpenRoom(state: GameState, width = 20, height = 20): GameState {
  const floorId =
    Object.entries(state.campaign.tiles).find(([, def]) => def.walkable && def.transparent)?.[0] ?? 'stone_floor';
  const tiles = Array.from({ length: width * height }, (_, idx) => ({
    x: idx % width,
    y: Math.floor(idx / width),
    tileId: floorId,
    explored: true
  }));
  return {
    ...state,
    engineMode: EngineMode.TurnBased,
    map: {
      width,
      height,
      tiles,
      isFullyExplored: true
    }
  };
}

function withFriendlyFirePolicy(state: GameState, policy: FriendlyFirePolicy): GameState {
  return {
    ...state,
    campaign: {
      ...state.campaign,
      rules: {
        ...state.campaign.rules,
        combat: {
          ...state.campaign.rules.combat,
          friendlyFirePolicy: policy
        }
      }
    }
  };
}

function spawnActor(
  stateIn: GameState,
  opts: {
    readonly name: string;
    readonly x: number;
    readonly y: number;
    readonly factionId: string;
    readonly attitude?: 'friendly' | 'neutral' | 'hostile';
    readonly hp?: number;
    readonly controllerEntityId?: EntityId;
    readonly stance?: 'aggressive' | 'defensive' | 'passive' | 'hold';
    readonly ai?: AIComponent;
  }
): { readonly state: GameState; readonly entityId: EntityId } {
  const [s1, entityId] = createEntity(stateIn);
  let state = s1;
  const hp = opts.hp ?? 100;
  state = addComponent(state, entityId, { type: ComponentType.Actor, speed: 100 });
  state = addComponent(state, entityId, { type: ComponentType.Identity, name: opts.name, mannerisms: [] });
  state = addComponent(state, entityId, { type: ComponentType.Position, x: opts.x, y: opts.y, z: 0 });
  state = addComponent(state, entityId, { type: ComponentType.Faction, factionId: opts.factionId } as FactionComponent);
  if (opts.attitude !== undefined) {
    state = addComponent(state, entityId, {
      type: ComponentType.Attitude,
      attitude: opts.attitude
    } as AttitudeComponent);
  }
  state = addComponent(state, entityId, {
    type: ComponentType.Fighter,
    hp,
    maxHp: hp,
    attack: 5,
    defense: 0,
    level: 1,
    xp: 0,
    xpGiven: 10
  } as FighterComponent);
  state = addComponent(state, entityId, {
    type: ComponentType.Memory,
    factionStandings: {},
    grudges: [],
    facts: [],
    knowledge: {}
  } as MemoryComponent);
  state = addComponent(state, entityId, { type: ComponentType.Inventory, items: [], baseCapacity: 30 });
  state = addComponent(state, entityId, {
    type: ComponentType.Equipment,
    slots: buildAnatomyEquipmentSlots('humanoid_biped')
  });
  if (opts.controllerEntityId !== undefined) {
    state = addComponent(state, entityId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: opts.controllerEntityId,
      kind: 'companion',
      stance: opts.stance ?? 'aggressive',
      tags: []
    } as ControllerLinkComponent);
  }
  if (opts.ai !== undefined) {
    state = addComponent(state, entityId, opts.ai);
  }
  return { state, entityId };
}

function buildLevel5WizardPlayer(stateIn: GameState, x: number, y: number): {
  readonly state: GameState;
  readonly wizardId: EntityId;
} {
  let state = stateIn;
  const existing = state.entities.find((id) => getComponent(state, id, ComponentType.Player) !== undefined);
  if (existing !== undefined) {
    state = removeEntity(state, existing);
  }
  const [s1, wizardId] = createEntity(state);
  state = s1;
  state = addComponent(state, wizardId, { type: ComponentType.Player });
  state = addComponent(state, wizardId, { type: ComponentType.Actor, speed: 100 });
  state = addComponent(state, wizardId, { type: ComponentType.Identity, name: 'Aldric', mannerisms: [] });
  state = addComponent(state, wizardId, { type: ComponentType.Position, x, y, z: 0 });
  state = addComponent(state, wizardId, { type: ComponentType.Faction, factionId: 'player' });
  state = addComponent(state, wizardId, {
    type: ComponentType.Fighter,
    hp: 40,
    maxHp: 40,
    attack: 4,
    defense: 10,
    level: 1,
    xp: 0,
    xpGiven: 0
  });
  state = addComponent(state, wizardId, { type: ComponentType.Inventory, items: [], baseCapacity: 30 });
  state = addComponent(state, wizardId, {
    type: ComponentType.Equipment,
    slots: buildAnatomyEquipmentSlots('humanoid_biped')
  });

  const draft: CharacterCreationDraft = {
    characterName: 'Aldric',
    raceId: 'human',
    classId: 'wizard',
    alignment: 'NG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 32,
    baseAbilityScores: { str: 8, dex: 14, con: 14, int: 18, wis: 10, cha: 10 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { concentration: 4, spellcraft: 4 },
    selectedFeats: ['spell_focus'],
    knownSpells: ['burning_hands', 'magic_missile'],
    equipmentPackageId: 'custom',
    equipmentMode: 'custom',
    customEquipmentItems: []
  };
  state = applyCharacterCreationToPlayer(state, wizardId, draft);

  for (let lvl = 2; lvl <= 5; lvl++) {
    const res = applyLevelUpToActor(state, wizardId, {
      classId: 'wizard',
      hpMethod: 'average',
      ...(lvl === 4 ? { abilityScoreIncrease: 'int' as const } : {}),
      addedSkillRanks: { concentration: 1, spellcraft: 1 },
      selectedFeats: [],
      ...(lvl === 5 ? { learnedSpells: ['fireball'] } : {})
    });
    expect(res.success).toBe(true);
    state = res.state;
  }

  // Prepare Fireball (3rd-level) and Burning Hands (1st-level) via live spellbook_actions SPOC
  state = prepareSpellIntoSlot(state, wizardId, 'wizard', 'fireball', 'general', 3);
  state = prepareSpellIntoSlot(state, wizardId, 'wizard', 'burning_hands', 'general', 1);
  state = prepareSpellIntoSlot(state, wizardId, 'wizard', 'burning_hands', 'general', 1);
  state = prepareSpellIntoSlot(state, wizardId, 'wizard', 'burning_hands', 'general', 1);
  state = prepareSpellIntoSlot(state, wizardId, 'wizard', 'burning_hands', 'general', 1);
  state = runActorTurnStart(state, wizardId);
  return { state, wizardId };
}

describe('Milestone 203 — Unified Friendly-Fire Policy SPOC, AI Dispositions & Ally-Hit Reactions', () => {
  const defaultCampaign = loadCampaignFromDisk('default');
  const dndCampaign = loadCampaignFromDisk('dnd35e-crypt');

  test('1. Effective policy defaults & 4-policy matrix across D&D 3.5e Fireball (with Judicious Spell), Dragon Breath, Cleave, Spatial AoE, Zap & Throw', () => {
    initRNG(20301);

    // A. Ruleset default policy & campaign override
    const baseDnd = buildGameState(dndCampaign, 20301);
    expect(resolveEffectiveFriendlyFirePolicy(baseDnd)).toBe(DND35E_DEFAULT_FRIENDLY_FIRE_POLICY);
    expect(resolveEffectiveFriendlyFirePolicy(withFriendlyFirePolicy(baseDnd, FriendlyFirePolicy.Never))).toBe(
      FriendlyFirePolicy.Never
    );

    // B. Live D&D 3.5e Fireball under AoEOnly vs Never vs Judicious Spell (skipAllies)
    let spellBase = makeOpenRoom(clearOtherActors(baseDnd, getPlayerEntityId(baseDnd)!));
    const wiz = buildLevel5WizardPlayer(spellBase, 3, 10);
    spellBase = wiz.state;
    const wizId = wiz.wizardId;

    const allySpawn = spawnActor(spellBase, {
      name: 'Lyra',
      x: 9,
      y: 10,
      factionId: 'player',
      attitude: 'friendly',
      hp: 100
    });
    spellBase = allySpawn.state;
    const foeSpawn = spawnActor(spellBase, {
      name: 'Goblin',
      x: 10,
      y: 10,
      factionId: 'monsters',
      attitude: 'hostile',
      hp: 100
    });
    spellBase = foeSpawn.state;

    // Default D&D 3.5e policy ('aoe_only'): Fireball harms BOTH foe and ally
    const castAoeOnly = executeDnD35eSpellCast(spellBase, wizId, { x: 10, y: 10, z: 0 }, {
      classId: 'wizard',
      spellId: 'fireball',
      spellLevel: 3
    });
    expect(castAoeOnly.success).toBe(true);
    expect((getComponent(castAoeOnly.state, foeSpawn.entityId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(100);
    expect((getComponent(castAoeOnly.state, allySpawn.entityId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(100);

    // Under policy 'never': Fireball harms foe, spares ally
    const castNever = executeDnD35eSpellCast(
      withFriendlyFirePolicy(spellBase, FriendlyFirePolicy.Never),
      wizId,
      { x: 10, y: 10, z: 0 },
      { classId: 'wizard', spellId: 'fireball', spellLevel: 3 }
    );
    expect(castNever.success).toBe(true);
    expect((getComponent(castNever.state, foeSpawn.entityId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(100);
    expect((getComponent(castNever.state, allySpawn.entityId, ComponentType.Fighter) as FighterComponent).hp).toBe(100);

    // Judicious Spell metamagic (skipAllies): spares ally even under 'aoe_only'
    const sysContent = getDnD35SystemContent(spellBase.campaign);
    const hasJudicious = sysContent?.feats?.judicious_spell !== undefined;
    if (hasJudicious) {
      const castJudicious = executeDnD35eSpellCast(spellBase, wizId, { x: 10, y: 10, z: 0 }, {
        classId: 'wizard',
        spellId: 'fireball',
        spellLevel: 3,
        metamagicFeatIds: ['judicious_spell']
      });
      expect(castJudicious.success).toBe(true);
      expect((getComponent(castJudicious.state, allySpawn.entityId, ComponentType.Fighter) as FighterComponent).hp).toBe(100);
    }

    // C. Live D&D 3.5e Dragon Breath Weapon: harms ally under 'aoe_only', spares ally under 'never'
    let breathState = makeOpenRoom(clearOtherActors(buildGameState(dndCampaign, 20302), getPlayerEntityId(buildGameState(dndCampaign, 20302))!));
    const oldP = getPlayerEntityId(breathState)!;
    breathState = removeEntity(breathState, oldP);
    const [bs1, dragonId] = createEntity(breathState);
    breathState = bs1;
    breathState = addComponent(breathState, dragonId, { type: ComponentType.Player });
    breathState = addComponent(breathState, dragonId, { type: ComponentType.Actor, speed: 100 });
    breathState = addComponent(breathState, dragonId, { type: ComponentType.Identity, name: 'Vael', mannerisms: [] });
    breathState = addComponent(breathState, dragonId, { type: ComponentType.Position, x: 5, y: 5, z: 0 });
    breathState = addComponent(breathState, dragonId, { type: ComponentType.Faction, factionId: 'player' });
    breathState = addComponent(breathState, dragonId, {
      type: ComponentType.Fighter,
      hp: 80,
      maxHp: 80,
      attack: 5,
      defense: 10,
      level: 1,
      xp: 0,
      xpGiven: 0
    });
    breathState = addComponent(breathState, dragonId, { type: ComponentType.Inventory, items: [], baseCapacity: 30 });
    breathState = addComponent(breathState, dragonId, {
      type: ComponentType.Equipment,
      slots: buildAnatomyEquipmentSlots('humanoid_biped')
    });
    breathState = applyCharacterCreationToPlayer(breathState, dragonId, {
      characterName: 'Vael',
      raceId: 'dragon_purple',
      dragonAgeCategoryId: 'wyrmling',
      startingRacialHdCount: 1,
      classId: 'dragon',
      alignment: 'LE',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 14, dex: 10, con: 14, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { hide: 4 },
      selectedFeats: ['power_attack'],
      knownSpells: [],
      equipmentPackageId: 'custom',
      equipmentMode: 'custom',
      customEquipmentItems: []
    });
    breathState = runActorTurnStart(breathState, dragonId);

    const bAlly = spawnActor(breathState, {
      name: 'DragonAlly',
      x: 7,
      y: 5,
      factionId: 'player',
      attitude: 'friendly',
      hp: 100
    });
    breathState = bAlly.state;
    const bFoe = spawnActor(breathState, {
      name: 'DragonFoe',
      x: 8,
      y: 5,
      factionId: 'monsters',
      attitude: 'hostile',
      hp: 100
    });
    breathState = bFoe.state;

    const breathModeId = 'cone_of_searing_energy';
    const afterBreathRealAoe = executeDragonBreathWeaponMode(breathState, dragonId, breathModeId, {
      targetPos: { x: 8, y: 5, z: 0 }
    });
    expect((getComponent(afterBreathRealAoe, bFoe.entityId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(100);
    expect((getComponent(afterBreathRealAoe, bAlly.entityId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(100);

    const afterBreathNever = executeDragonBreathWeaponMode(
      withFriendlyFirePolicy(breathState, FriendlyFirePolicy.Never),
      dragonId,
      breathModeId,
      { targetPos: { x: 8, y: 5, z: 0 } }
    );
    expect((getComponent(afterBreathNever, bFoe.entityId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(100);
    expect((getComponent(afterBreathNever, bAlly.entityId, ComponentType.Fighter) as FighterComponent).hp).toBe(100);

    // D. Live Cleave pipeline: skips adjacent ally under 'aoe_only' & 'line_of_fire', cleaves under 'always'
    let cleaveState = makeOpenRoom(clearOtherActors(buildGameState(dndCampaign, 20303), getPlayerEntityId(buildGameState(dndCampaign, 20303))!));
    const oldCp = getPlayerEntityId(cleaveState)!;
    cleaveState = removeEntity(cleaveState, oldCp);
    const [cs1, fighterId] = createEntity(cleaveState);
    cleaveState = cs1;
    cleaveState = addComponent(cleaveState, fighterId, { type: ComponentType.Player });
    cleaveState = addComponent(cleaveState, fighterId, { type: ComponentType.Actor, speed: 100 });
    cleaveState = addComponent(cleaveState, fighterId, { type: ComponentType.Identity, name: 'Kael', mannerisms: [] });
    cleaveState = addComponent(cleaveState, fighterId, { type: ComponentType.Position, x: 5, y: 5, z: 0 });
    cleaveState = addComponent(cleaveState, fighterId, { type: ComponentType.Faction, factionId: 'player' });
    cleaveState = addComponent(cleaveState, fighterId, {
      type: ComponentType.Fighter,
      hp: 40,
      maxHp: 40,
      attack: 10,
      defense: 10,
      level: 1,
      xp: 0,
      xpGiven: 0
    });
    cleaveState = addComponent(cleaveState, fighterId, { type: ComponentType.Inventory, items: [], baseCapacity: 30 });
    cleaveState = addComponent(cleaveState, fighterId, {
      type: ComponentType.Equipment,
      slots: buildAnatomyEquipmentSlots('humanoid_biped')
    });
    cleaveState = applyCharacterCreationToPlayer(cleaveState, fighterId, {
      characterName: 'Kael',
      raceId: 'human',
      classId: 'fighter',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 18, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { climb: 4 },
      selectedFeats: ['power_attack', 'cleave'],
      knownSpells: [],
      equipmentPackageId: 'custom',
      equipmentMode: 'custom',
      customEquipmentItems: []
    });
    const cDropped = spawnActor(cleaveState, { name: 'FallenOrc', x: 6, y: 5, factionId: 'monsters', attitude: 'hostile', hp: 0 });
    cleaveState = cDropped.state;
    const cAlly = spawnActor(cleaveState, { name: 'AdjacentAlly', x: 5, y: 6, factionId: 'player', attitude: 'friendly', hp: 100 });
    cleaveState = cAlly.state;
    const fighterDag = evaluateDnD35eEntityDAG(cleaveState, fighterId)!;
    const strikeProfile = fighterDag.attackRoutine.strikes[0]!;

    const cleaveAoeOnly = resolveOnDropCleaveFollowup(
      cleaveState,
      fighterId,
      cDropped.entityId,
      strikeProfile,
      10,
      fighterDag,
      0,
      19
    );
    expect(cleaveAoeOnly.cleavesUsed).toBe(0);
    expect((getComponent(cleaveAoeOnly.state, cAlly.entityId, ComponentType.Fighter) as FighterComponent).hp).toBe(100);

    const cleaveAlways = resolveOnDropCleaveFollowup(
      withFriendlyFirePolicy(cleaveState, FriendlyFirePolicy.Always),
      fighterId,
      cDropped.entityId,
      strikeProfile,
      10,
      fighterDag,
      0,
      19
    );
    expect(cleaveAlways.cleavesUsed).toBe(1);
    expect(getComponent(cleaveAlways.state, cAlly.entityId, ComponentType.Damage)).toBeDefined();

    // E. Classic Spatial AoE, Zap (Bolt & Beam), and Thrown Projectile across policies
    let classicState = makeOpenRoom(clearOtherActors(buildGameState(defaultCampaign, 20304), getPlayerEntityId(buildGameState(defaultCampaign, 20304))!));
    const cPlayer = getPlayerEntityId(classicState)!;
    classicState = addComponent(classicState, cPlayer, { type: ComponentType.Position, x: 4, y: 5, z: 0 });
    const cMidAlly = spawnActor(classicState, { name: 'ShieldAlly', x: 6, y: 5, factionId: 'player', attitude: 'friendly', hp: 50 });
    classicState = cMidAlly.state;
    const cFarFoe = spawnActor(classicState, { name: 'TargetGoblin', x: 8, y: 5, factionId: 'monsters', attitude: 'hostile', hp: 50 });
    classicState = cFarFoe.state;

    // Spatial AoE (`resolveDamageAreaEffect`)
    const aoeDef = { type: 'damage_area' as const, value: 8, radius: 5, message: '{target} takes {value}!' };
    const spatialNever = resolveDamageAreaEffect(withFriendlyFirePolicy(classicState, FriendlyFirePolicy.Never), cPlayer, aoeDef);
    expect(getComponent(spatialNever, cMidAlly.entityId, ComponentType.Damage)).toBeUndefined();
    expect(getComponent(spatialNever, cFarFoe.entityId, ComponentType.Damage)).toBeDefined();

    const spatialAoe = resolveDamageAreaEffect(withFriendlyFirePolicy(classicState, FriendlyFirePolicy.AoEOnly), cPlayer, aoeDef);
    expect(getComponent(spatialAoe, cMidAlly.entityId, ComponentType.Damage)).toBeDefined();
    expect(getComponent(spatialAoe, cFarFoe.entityId, ComponentType.Damage)).toBeDefined();

    // Zap Bolt (`wand_of_fire`): passes through ShieldAlly under 'aoe_only', hits ShieldAlly under 'line_of_fire'
    const [z1, boltWandId] = spawnItem(classicState, 'wand_of_fire');
    const cInv = getComponent(z1, cPlayer, ComponentType.Inventory) as InventoryComponent;
    const withBoltWand = addComponent(z1, cPlayer, { ...cInv, items: [...cInv.items, boltWandId] });

    const boltAoeOnly = applyIntentWithCost(withFriendlyFirePolicy(withBoltWand, FriendlyFirePolicy.AoEOnly), {
      type: IntentType.Apply,
      entityId: cPlayer,
      verb: 'zap',
      toolEntityId: boltWandId,
      target: { type: 'tile', x: 8, y: 5, z: 0 }
    }).state;
    expect((getComponent(boltAoeOnly, cMidAlly.entityId, ComponentType.Fighter) as FighterComponent).hp).toBe(50);
    expect((getComponent(boltAoeOnly, cFarFoe.entityId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(50);

    const boltLof = applyIntentWithCost(withFriendlyFirePolicy(withBoltWand, FriendlyFirePolicy.LineOfFire), {
      type: IntentType.Apply,
      entityId: cPlayer,
      verb: 'zap',
      toolEntityId: boltWandId,
      target: { type: 'tile', x: 8, y: 5, z: 0 }
    }).state;
    expect((getComponent(boltLof, cMidAlly.entityId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(50);
    expect((getComponent(boltLof, cFarFoe.entityId, ComponentType.Fighter) as FighterComponent).hp).toBe(50);

    // Zap Beam (`wand_of_lightning`): spares ShieldAlly under 'never', pierces both under 'aoe_only'
    const [z2, beamWandId] = spawnItem(classicState, 'wand_of_lightning');
    const cInv2 = getComponent(z2, cPlayer, ComponentType.Inventory) as InventoryComponent;
    const withBeamWand = addComponent(z2, cPlayer, { ...cInv2, items: [...cInv2.items, beamWandId] });

    const beamNever = applyIntentWithCost(withFriendlyFirePolicy(withBeamWand, FriendlyFirePolicy.Never), {
      type: IntentType.Apply,
      entityId: cPlayer,
      verb: 'zap',
      toolEntityId: beamWandId,
      target: { type: 'tile', x: 8, y: 5, z: 0 }
    }).state;
    expect((getComponent(beamNever, cMidAlly.entityId, ComponentType.Fighter) as FighterComponent).hp).toBe(50);
    expect((getComponent(beamNever, cFarFoe.entityId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(50);

    const beamAoeOnly = applyIntentWithCost(withFriendlyFirePolicy(withBeamWand, FriendlyFirePolicy.AoEOnly), {
      type: IntentType.Apply,
      entityId: cPlayer,
      verb: 'zap',
      toolEntityId: beamWandId,
      target: { type: 'tile', x: 8, y: 5, z: 0 }
    }).state;
    expect((getComponent(beamAoeOnly, cMidAlly.entityId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(50);
    expect((getComponent(beamAoeOnly, cFarFoe.entityId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(50);

    // Thrown Projectile (`throwing_knife`): passes through ShieldAlly under 'aoe_only', hits ShieldAlly under 'line_of_fire'
    const [t1, knifeId] = spawnItem(classicState, 'throwing_knife');
    const cInv3 = getComponent(t1, cPlayer, ComponentType.Inventory) as InventoryComponent;
    const withKnife = addComponent(t1, cPlayer, { ...cInv3, items: [...cInv3.items, knifeId] });

    const throwAoeOnly = applyIntentWithCost(withFriendlyFirePolicy(withKnife, FriendlyFirePolicy.AoEOnly), {
      type: IntentType.Apply,
      entityId: cPlayer,
      verb: 'throw',
      toolEntityId: knifeId,
      target: { type: 'tile', x: 8, y: 5, z: 0 }
    }).state;
    expect((getComponent(throwAoeOnly, cMidAlly.entityId, ComponentType.Fighter) as FighterComponent).hp).toBe(50);
    expect((getComponent(throwAoeOnly, cFarFoe.entityId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(50);

    const throwLof = applyIntentWithCost(withFriendlyFirePolicy(withKnife, FriendlyFirePolicy.LineOfFire), {
      type: IntentType.Apply,
      entityId: cPlayer,
      verb: 'throw',
      toolEntityId: knifeId,
      target: { type: 'tile', x: 8, y: 5, z: 0 }
    }).state;
    expect((getComponent(throwLof, cMidAlly.entityId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(50);
    expect((getComponent(throwLof, cFarFoe.entityId, ComponentType.Fighter) as FighterComponent).hp).toBe(50);

    // Explicit direct single-target check via SPOC: "off is off" blocks allied targets under Never
    expect(
      canAttackHarmTarget(
        withFriendlyFirePolicy(classicState, FriendlyFirePolicy.Never),
        cPlayer,
        cMidAlly.entityId,
        AttackDeliveryKind.SingleTarget,
        {
          isExplicitTarget: true
        }
      )
    ).toBe(false);
  });

  test('2. AI Friendly-Fire Dispositions (cautious / pragmatic / reckless / fanatic + confused override) across spell and ranged throw pipelines', () => {
    initRNG(20305);
    let base = makeOpenRoom(clearOtherActors(buildGameState(defaultCampaign, 20305), getPlayerEntityId(buildGameState(defaultCampaign, 20305))!));
    const playerId = getPlayerEntityId(base)!;
    base = addComponent(base, playerId, { type: ComponentType.Position, x: 7, y: 5, z: 0 });

    // Register an AI profile with an AoE spell behavior + a custom damage_area effect
    base = {
      ...base,
      campaign: {
        ...base.campaign,
        effects: {
          ...base.campaign.effects,
          test_blast_aoe: {
            type: 'damage_area',
            value: 10,
            radius: 3,
            message: '{target} is blasted for {value}!'
          }
        },
        ai: {
          ...base.campaign.ai,
          test_caster_profile: {
            id: 'test_caster_profile',
            name: 'Test Caster',
            behaviors: [
              {
                behaviorId: 'spell',
                priority: 100,
                abilities: [
                  {
                    effectId: 'test_blast_aoe',
                    abilityName: 'Arcane Nova',
                    range: 5,
                    cooldown: 2,
                    aoeRadiusTiles: 3
                  }
                ]
              }
            ]
          },
          test_thrower_profile: {
            id: 'test_thrower_profile',
            name: 'Test Thrower',
            behaviors: [{ behaviorId: 'ranged', priority: 100 }]
          }
        }
      }
    };

    // Spawn an enemy mage at (5,5) with 1 ally at (6,5) and 1 hostile player at (7,5) -> 1:1 enemy:ally
    const mage = spawnActor(base, {
      name: 'BanditMage',
      x: 5,
      y: 5,
      factionId: 'bandits',
      attitude: 'hostile',
      ai: {
        type: ComponentType.AI,
        profileId: 'test_caster_profile',
        friendlyFireDisposition: FriendlyFireDisposition.Cautious
      }
    });
    let s1v1 = mage.state;
    const orcAlly = spawnActor(s1v1, {
      name: 'BanditGrunt',
      x: 6,
      y: 5,
      factionId: 'bandits',
      attitude: 'hostile'
    });
    s1v1 = orcAlly.state;

    // Cautious holds fire at 1:1
    expect(processAITurn(s1v1, mage.entityId).intent).toBeNull();

    // Pragmatic holds fire at 1:1 (needs >= 2:1)
    const pragmatic1v1 = addComponent(s1v1, mage.entityId, {
      type: ComponentType.AI,
      profileId: 'test_caster_profile',
      friendlyFireDisposition: FriendlyFireDisposition.Pragmatic
    } as AIComponent);
    expect(processAITurn(pragmatic1v1, mage.entityId).intent).toBeNull();

    // Pragmatic fires at 2:1 (add a second player-faction hostile inside radius)
    const secondHostile = spawnActor(pragmatic1v1, {
      name: 'PlayerGuard',
      x: 6,
      y: 6,
      factionId: 'town',
      attitude: 'friendly'
    });
    const pragmatic2v1Result = processAITurn(secondHostile.state, mage.entityId);
    expect(pragmatic2v1Result.intent?.type).toBe(IntentType.UseAbility);

    // Reckless fires at 1:1 even with OrcGrunt inside the blast
    const reckless1v1 = addComponent(s1v1, mage.entityId, {
      type: ComponentType.AI,
      profileId: 'test_caster_profile',
      friendlyFireDisposition: FriendlyFireDisposition.Reckless
    } as AIComponent);
    expect(processAITurn(reckless1v1, mage.entityId).intent?.type).toBe(IntentType.UseAbility);

    // Cautious + 'confused' status dynamically overrides to Reckless and fires!
    const confusedCautious = addComponent(s1v1, mage.entityId, {
      type: ComponentType.StatusEffects,
      activeEffects: [
        {
          effectId: 'confused',
          name: 'Confused',
          duration: 3,
          sourceEntityId: playerId
        }
      ]
    } as StatusEffectsComponent);
    expect(resolveActorFriendlyFireDisposition(confusedCautious, mage.entityId)).toBe(FriendlyFireDisposition.Reckless);
    // Confused actors now execute authentic M246 confusion behavior (random movement / errant attack) via causesConfusion
    const confusedIntent = processAITurn(confusedCautious, mage.entityId).intent?.type;
    expect(confusedIntent === IntentType.Move || confusedIntent === IntentType.UseAbility).toBe(true);

    // Self-exposure check: Reckless refuses when self is in blast, Fanatic fires even when hitting self
    const selfBlastExposure = predictFriendlyFireExposure(s1v1, mage.entityId, {
      deliveryKind: AttackDeliveryKind.AreaEffect,
      originPos: { x: 5, y: 5, z: 0 },
      targetPos: { x: 5, y: 5, z: 0 },
      radiusTiles: 3,
      isOffensive: true,
      allowSelfHit: true
    });
    expect(selfBlastExposure.hitsSelf).toBe(true);
    expect(evaluateDispositionAllowsAttack(FriendlyFireDisposition.Reckless, selfBlastExposure)).toBe(false);
    expect(evaluateDispositionAllowsAttack(FriendlyFireDisposition.Fanatic, selfBlastExposure)).toBe(true);

    // Ranged throw disposition under 'line_of_fire': BlockingBandit at (6,5) blocks throw from (5,5) to Player at (7,5)
    let throwState = withFriendlyFirePolicy(base, FriendlyFirePolicy.LineOfFire);
    const thrower = spawnActor(throwState, {
      name: 'BanditSkirmisher',
      x: 5,
      y: 5,
      factionId: 'bandits',
      attitude: 'hostile',
      ai: {
        type: ComponentType.AI,
        profileId: 'test_thrower_profile',
        friendlyFireDisposition: FriendlyFireDisposition.Cautious
      }
    });
    throwState = thrower.state;
    const [ts1, tKnife] = spawnItem(throwState, 'throwing_knife');
    const tInv = getComponent(ts1, thrower.entityId, ComponentType.Inventory) as InventoryComponent;
    throwState = addComponent(ts1, thrower.entityId, { ...tInv, items: [...tInv.items, tKnife] });
    const blockerOrc = spawnActor(throwState, {
      name: 'BlockingBandit',
      x: 6,
      y: 5,
      factionId: 'bandits',
      attitude: 'hostile'
    });
    throwState = blockerOrc.state;

    // Under 'line_of_fire', BlockingBandit completely intercepts the throw (0 hostiles hit), so thrower holds fire
    expect(processAITurn(throwState, thrower.entityId).intent).toBeNull();
    // Under 'aoe_only', thrown projectiles pass through allies cleanly, so the same Cautious thrower throws!
    expect(processAITurn(withFriendlyFirePolicy(throwState, FriendlyFirePolicy.AoEOnly), thrower.entityId).intent?.type).toBe(
      IntentType.Apply
    );
  });

  test('3. Diegetic targeting cursor warnings on Tactical Overlay DTO & ASCII Viewport Snapshot', () => {
    initRNG(20306);
    let state = makeOpenRoom(clearOtherActors(buildGameState(dndCampaign, 20306), getPlayerEntityId(buildGameState(dndCampaign, 20306))!));
    const playerId = getPlayerEntityId(state)!;
    state = addComponent(state, playerId, { type: ComponentType.Position, x: 4, y: 6, z: 0 });
    const ally1 = spawnActor(state, { name: 'CompanionA', x: 8, y: 6, factionId: 'player', attitude: 'friendly' });
    state = ally1.state;
    const foe1 = spawnActor(state, { name: 'SkeletonA', x: 9, y: 6, factionId: 'monsters', attitude: 'hostile' });
    state = foe1.state;

    // Active offensive AoE spell targeting centered on (9,6) radius 2 catches CompanionA at (8,6)
    const aimingAoE: GameState = {
      ...state,
      targetingMode: {
        active: true,
        x: 9,
        y: 6,
        radius: 2,
        context: {
          verb: 'cast_spell',
          spellId: 'fireball',
          classId: 'wizard',
          isOffensive: true
        }
      }
    };

    const allVisible = new Set<number>(Array.from({ length: 20 * 20 }, (_, i) => i));
    const tactical = buildTacticalViewportData(aimingAoE, 0, 0, 20, 20, allVisible);
    expect(tactical.cursor?.friendlyFireWarning).toBeDefined();
    expect(tactical.cursor?.friendlyFireWarning?.allyCount).toBe(1);
    expect(tactical.cursor?.friendlyFireWarning?.severity).toBe('warn');
    expect(tactical.cursor?.friendlyFireWarning?.label).toContain('ALLY IN BLAST');

    const ascii = buildViewportSnapshot(aimingAoE, 20, 20);
    const allyCell = ascii.cells.find((c) => c.vx === 8 - ascii.cameraX && c.vy === 6 - ascii.cameraY);
    expect(allyCell?.highlight?.glyph).toBe(FF_WARNING_MARKER_GLYPH);
    expect(allyCell?.highlight?.bg).toBe(FF_WARNING_ASCII_BG);

    // Judicious Spell (`skipAllies: true`) clears the warning cleanly
    const aimingJudicious: GameState = {
      ...aimingAoE,
      targetingMode: {
        ...aimingAoE.targetingMode!,
        context: {
          ...aimingAoE.targetingMode!.context!,
          skipAllies: true
        }
      }
    };
    const tacticalSafe = buildTacticalViewportData(aimingJudicious, 0, 0, 20, 20, allVisible);
    expect(tacticalSafe.cursor?.friendlyFireWarning).toBeUndefined();

    // Policy 'never' also clears the warning cleanly
    const tacticalNever = buildTacticalViewportData(
      withFriendlyFirePolicy(aimingAoE, FriendlyFirePolicy.Never),
      0,
      0,
      20,
      20,
      allVisible
    );
    expect(tacticalNever.cursor?.friendlyFireWarning).toBeUndefined();
  });

  test('4. End-to-end Ally-Hit Reactions via live applyIntentWithCost (D&D 3.5e inline damage stabilization fix + companion 3-strike & severe betrayal + non-companion hostility)', () => {
    initRNG(20307);
    let base = makeOpenRoom(clearOtherActors(buildGameState(dndCampaign, 20307), getPlayerEntityId(buildGameState(dndCampaign, 20307))!));
    const wiz = buildLevel5WizardPlayer(base, 4, 10);
    base = wiz.state;
    const wizId = wiz.wizardId;

    // Companion with high HP (500) so individual 1st-level Burning Hands casts are non-severe (< 50% max HP)
    const compSpawn = spawnActor(base, {
      name: 'Bram',
      x: 5,
      y: 10,
      factionId: 'player',
      attitude: 'friendly',
      hp: 500,
      controllerEntityId: wizId,
      stance: 'aggressive'
    });
    let state = compSpawn.state;
    const compId = compSpawn.entityId;
    // Set an explicit commandTargetId to prove Strike 2 clears it
    const foe = spawnActor(state, {
      name: 'TargetDummy',
      x: 6,
      y: 10,
      factionId: 'monsters',
      attitude: 'hostile',
      hp: 500
    });
    state = foe.state;
    const initialLink = getComponent(state, compId, ComponentType.ControllerLink) as ControllerLinkComponent;
    state = addComponent(state, compId, { ...initialLink, commandTargetId: foe.entityId });

    // Helper: fire a real 1st-level Burning Hands cone via IntentType.FireAimed -> applyIntentWithCost
    const fireBurningHands = (s: GameState, targetX: number, targetY: number): GameState => {
      const prepared = runActorTurnStart(s, wizId);
      const book = getDnD35EntityData(prepared, wizId).spellbooksByClass?.wizard;
      const openSlot = book?.preparedSlots?.find((sl) => sl.preparedSpellId === 'burning_hands' && !sl.expended);
      const aimed: GameState = {
        ...prepared,
        targetingMode: {
          active: true,
          x: targetX,
          y: targetY,
          radius: 3,
          context: {
            verb: 'cast_spell',
            spellId: 'burning_hands',
            classId: 'wizard',
            ...(openSlot !== undefined ? { slotId: openSlot.slotId } : {}),
            spellLevel: 1,
            aoeShape: 'cone',
            isOffensive: true
          }
        }
      };
      return applyIntentWithCost(aimed, { type: IntentType.FireAimed, entityId: wizId }).state;
    };

    // --- Strike 1: Warning bark, thought, deed tag, axis shift; stays allied & aggressive ---
    state = fireBurningHands(state, 6, 10);
    const mem1 = getComponent(state, compId, ComponentType.Memory) as MemoryComponent;
    const link1 = getComponent(state, compId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
    expect(mem1.friendlyFireHitsReceived).toBe(1);
    expect(mem1.facts).toContain(DEED_TAG_FRIENDLY_FIRE);
    expect(mem1.thoughts?.some((t) => t.thoughtId === ThoughtSlot.HitByFriendlyFire)).toBe(true);
    const axes1 = getDirectedSocialAxes(state, compId, wizId);
    expect(axes1[FF_RELATIONSHIP_AXIS_RESENTMENT]).toBeGreaterThan(0);
    expect(axes1[FF_RELATIONSHIP_AXIS_LOYALTY]).toBeLessThan(0);
    expect(
      getDirectedSocialEdge(state, compId, wizId)?.opinionModifiers.some(
        (m) => m.modifierId === OPINION_MOD_FRIENDLY_FIRE_ID
      )
    ).toBe(true);
    expect(link1?.stance).toBe('aggressive');
    expect(isHostile(state, compId, wizId)).toBe(false);
    expect(state.visualEffects.some((fx) => fx.content === FF_BARK_STRIKE_1)).toBe(true);

    // --- Strike 2: Drops stance to 'passive' and clears commandTargetId ---
    state = fireBurningHands(state, 6, 10);
    const mem2 = getComponent(state, compId, ComponentType.Memory) as MemoryComponent;
    const link2 = getComponent(state, compId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
    expect(mem2.friendlyFireHitsReceived).toBe(2);
    expect(link2?.stance).toBe('passive');
    expect(link2?.commandTargetId).toBeUndefined();
    expect(isHostile(state, compId, wizId)).toBe(false);
    expect(state.visualEffects.some((fx) => fx.content === FF_BARK_STRIKE_2)).toBe(true);

    // --- Strike 3: Betrayal -> severs ControllerLink, increments timesBetrayed, provokes hostility ---
    state = fireBurningHands(state, 6, 10);
    const mem3 = getComponent(state, compId, ComponentType.Memory) as MemoryComponent;
    const link3 = getComponent(state, compId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
    expect(mem3.friendlyFireHitsReceived).toBe(3);
    expect(mem3.timesBetrayed).toBeGreaterThanOrEqual(1);
    expect(link3).toBeUndefined();
    expect(isHostile(state, compId, wizId)).toBe(true);
    expect(state.visualEffects.some((fx) => fx.content === FF_BARK_BETRAYAL)).toBe(true);

    // --- Severe (>= 50% max HP) single-hit immediate betrayal test (survives with >= 50% max HP lost) ---
    initRNG(1);
    const fragileComp = spawnActor(base, {
      name: 'FragileAlly',
      x: 5,
      y: 10,
      factionId: 'player',
      attitude: 'friendly',
      hp: 18,
      controllerEntityId: wizId,
      stance: 'defensive'
    });
    const afterSevere = fireBurningHands(fragileComp.state, 6, 10);
    expect(getComponent(afterSevere, fragileComp.entityId, ComponentType.Fighter)).toBeDefined();
    expect(getComponent(afterSevere, fragileComp.entityId, ComponentType.ControllerLink)).toBeUndefined();
    expect(isHostile(afterSevere, fragileComp.entityId, wizId)).toBe(true);
    expect((getComponent(afterSevere, fragileComp.entityId, ComponentType.Memory) as MemoryComponent).timesBetrayed).toBeGreaterThanOrEqual(1);

    // --- Non-companion surviving friendly town NPC hit by inline D&D 3.5e spell via applyIntentWithCost ---
    const townTplId =
      Object.entries(base.campaign.entities).find(([, tpl]) => tpl.isActor === true && tpl.faction === 'town')?.[0] ??
      'villager';
    let [townState, npcId] = spawnEntity(base, townTplId, 5, 10);
    townState = addComponent(townState, npcId, { type: ComponentType.Faction, factionId: 'town' } as FactionComponent);
    townState = addComponent(townState, npcId, { type: ComponentType.Attitude, attitude: 'friendly' } as AttitudeComponent);
    townState = addComponent(townState, npcId, {
      type: ComponentType.Fighter,
      hp: 200,
      maxHp: 200,
      attack: 5,
      defense: 0,
      level: 1,
      xp: 0,
      xpGiven: 10
    } as FighterComponent);
    townState = addComponent(townState, npcId, {
      type: ComponentType.Memory,
      factionStandings: {},
      grudges: [],
      facts: [],
      knowledge: {}
    } as MemoryComponent);

    const afterTownSpell = fireBurningHands(townState, 6, 10);
    const wizMem = getComponent(afterTownSpell, wizId, ComponentType.Memory) as MemoryComponent;
    const npcMem = getComponent(afterTownSpell, npcId, ComponentType.Memory) as MemoryComponent;
    expect(wizMem.factionStandings.town ?? 0).toBeLessThan(0);
    expect(npcMem.facts).toContain(DEED_TAG_FRIENDLY_FIRE);
    expect(npcMem.thoughts?.some((t) => t.thoughtId === ThoughtSlot.HitByFriendlyFire)).toBe(true);
    expect(isHostile(afterTownSpell, npcId, wizId)).toBe(true);
    expect(afterTownSpell.visualEffects.some((fx) => fx.content === FF_BARK_NEUTRAL_HIT)).toBe(true);
  });

  test('5. Audit remediations: confused/berserk policy escalation, off-is-off Never, debuff AoE & scroll guard, beneficial wands, unified 90-deg cone preview, Cartridge infighting matrix & Editor nativeEnum defaults', () => {
    initRNG(20350);
    let dndState = makeOpenRoom(clearOtherActors(buildGameState(dndCampaign, 20350), getPlayerEntityId(buildGameState(dndCampaign, 20350))!));
    const wiz = buildLevel5WizardPlayer(dndState, 5, 10);
    dndState = wiz.state;
    const wizId = wiz.wizardId;

    const ally = spawnActor(dndState, {
      name: 'Shieldmate',
      x: 7,
      y: 10,
      factionId: 'player',
      attitude: 'friendly',
      hp: 80,
      controllerEntityId: wizId
    });
    dndState = ally.state;
    const neutral = spawnActor(dndState, {
      name: 'Bystander',
      x: 8,
      y: 10,
      factionId: 'town',
      attitude: 'neutral',
      hp: 80
    });
    dndState = neutral.state;

    // A. "Off is off" under FriendlyFirePolicy.Never: allies cannot be harmed even on explicit SingleTarget / LineOfFire
    const neverState = withFriendlyFirePolicy(dndState, FriendlyFirePolicy.Never);
    expect(
      canAttackHarmTarget(neverState, wizId, ally.entityId, AttackDeliveryKind.SingleTarget, {
        isOffensive: true,
        isExplicitTarget: true
      })
    ).toBe(false);
    expect(
      canAttackHarmTarget(neverState, wizId, ally.entityId, AttackDeliveryKind.LineOfFire, {
        isOffensive: true,
        isExplicitTarget: true
      })
    ).toBe(false);
    // Deliberate melee SingleTarget on a neutral NPC remains allowed under Never
    expect(
      canAttackHarmTarget(neverState, wizId, neutral.entityId, AttackDeliveryKind.SingleTarget, {
        isOffensive: true,
        isExplicitTarget: true
      })
    ).toBe(true);

    // B. Confused / Berserk attacker escalates policy to Always AND overrides skipAllies even under Never
    const confusedNever = addComponent(neverState, wizId, {
      type: ComponentType.StatusEffects,
      activeEffects: [{ effectId: 'confused', duration: 3 }]
    } as StatusEffectsComponent);
    expect(
      canAttackHarmTarget(confusedNever, wizId, ally.entityId, AttackDeliveryKind.AreaEffect, {
        isOffensive: true,
        skipAllies: true
      })
    ).toBe(true);
    const berserkNever = addComponent(neverState, wizId, {
      type: ComponentType.Memory,
      factionStandings: {},
      grudges: [],
      facts: [],
      knowledge: {},
      activeMentalBreak: {
        kind: CanonicalMentalBreakKind.Berserk,
        remainingTurns: 5,
        reason: 'Audit test berserk'
      }
    } as MemoryComponent);
    expect(
      canAttackHarmTarget(berserkNever, wizId, ally.entityId, AttackDeliveryKind.Cleave, {
        isOffensive: true
      })
    ).toBe(true);

    // C. Offensive debuff / condition AoE spells (e.g. color_spray / sleep / glitterdust) classify as offensive
    const sys = getDnD35SystemContent(dndState.campaign);
    const conditionAoESpell = Object.values(sys?.spells ?? {}).find(
      (sp) =>
        sp.aoeRadiusFt > 0 &&
        sp.effectUnits.some((u) => u.type === 'condition' && u.curesConditions.length === 0) &&
        !sp.effectUnits.some((u) => u.type === 'damage')
    );
    expect(conditionAoESpell).toBeDefined();
    if (conditionAoESpell) {
      expect(isOffensiveDnD35Spell(conditionAoESpell, dndState.campaign.status)).toBe(true);
    }

    // D. Scroll/wand AoE item under Never does NOT fall back to hitting a spared ally
    const allyHpBeforeItem = (getComponent(neverState, ally.entityId, ComponentType.Fighter) as FighterComponent).hp;
    const afterScrollFireball = resolveDnD35eSpellItemEffect(
      neverState,
      wizId,
      'spell:fireball',
      'Scroll of Fireball',
      ally.entityId
    );
    expect(afterScrollFireball).not.toBeNull();
    if (afterScrollFireball) {
      expect(
        (getComponent(afterScrollFireball, ally.entityId, ComponentType.Fighter) as FighterComponent).hp
      ).toBe(allyHpBeforeItem);
    }

    // E. Non-offensive Wand of Healing returns isOffensiveItemEffect=false and emits no targeting FF warning
    const classicBase = makeOpenRoom(clearOtherActors(buildGameState(defaultCampaign, 20351), getPlayerEntityId(buildGameState(defaultCampaign, 20351))!));
    const classicPlayer = getPlayerEntityId(classicBase)!;
    const healEffect = Object.values(classicBase.campaign.effects).find((e) => e.type === 'heal');
    expect(healEffect).toBeDefined();
    expect(isOffensiveItemEffect(classicBase, healEffect)).toBe(false);
    const healWandState: GameState = {
      ...classicBase,
      campaign: {
        ...classicBase.campaign,
        items: {
          ...classicBase.campaign.items,
          test_heal_wand: {
            id: 'test_heal_wand',
            name: 'Wand of Healing',
            description: 'Heals along a bolt',
            glyph: '/',
            fg: '#38bdf8',
            bg: 'transparent',
            category: 'wand',
            tags: ['wand'],
            weight: 1,
            baseValue: 50,
            zappable: {
              effectId: healEffect!.id,
              range: 6,
              charges: 5,
              maxCharges: 5,
              pattern: 'bolt'
            }
          }
        }
      }
    };
    const [withHealWand, healWandId] = spawnItem(healWandState, 'test_heal_wand', 5, 5);
    const healTargetState: GameState = {
      ...withHealWand,
      targetingMode: {
        active: true,
        x: 7,
        y: 5,
        maxRangeTiles: 6,
        context: { verb: 'zap', toolEntityId: healWandId }
      }
    };
    expect(evaluateTargetingModeFriendlyFire(healTargetState)).toBeUndefined();

    // F. Unified Magic & Psionics targeting spec + exact D&D 3.5e 90° cone preview catches outer-flank ally
    // Player at (5,10), aiming east to (8,10): a 90° cone includes (7,12) at 45° off-axis, whereas a 45° cone missed it!
    const flankAlly = spawnActor(dndState, {
      name: 'FlankAlly',
      x: 7,
      y: 12,
      factionId: 'player',
      attitude: 'friendly',
      hp: 60
    });
    const coneSpec = buildDnD35eTargetingSpec({
      baseContext: { verb: 'manifest_power', spellId: 'energy_cone' },
      aoeShape: 'cone',
      aoeRadiusFt: 15,
      maxRangeTiles: 3,
      isOffensive: true
    });
    expect(coneSpec.radiusTiles).toBe(3);
    expect(coneSpec.context.aoeShape).toBe('cone');
    expect(coneSpec.context.isOffensive).toBe(true);
    const coneTargetingState: GameState = {
      ...flankAlly.state,
      targetingMode: {
        active: true,
        x: 8,
        y: 10,
        radius: coneSpec.radiusTiles,
        maxRangeTiles: coneSpec.maxRangeTiles,
        context: coneSpec.context
      }
    };
    const coneExposure = evaluateTargetingModeFriendlyFire(coneTargetingState);
    expect(coneExposure).toBeDefined();
    expect(coneExposure?.allyIds).toContain(flankAlly.entityId);
    expect(coneExposure?.previewTiles?.length).toBeGreaterThan(0);

    // G. Console default (0% NPC-vs-NPC infighting on classic) vs D&D 3.5e Cartridge condition matrix
    let classicNpcState = classicBase;
    const npcA = spawnActor(classicNpcState, {
      name: 'GoblinCaster',
      x: 5,
      y: 6,
      factionId: 'monsters',
      attitude: 'hostile',
      hp: 50
    });
    classicNpcState = npcA.state;
    const npcB = spawnActor(classicNpcState, {
      name: 'GoblinGrunt',
      x: 6,
      y: 6,
      factionId: 'monsters',
      attitude: 'hostile',
      hp: 50
    });
    classicNpcState = npcB.state;
    const classicEventStart = classicNpcState.events.length;
    classicNpcState = {
      ...classicNpcState,
      events: [
        ...classicNpcState.events,
        {
          type: GameEventType.EntityDamaged,
          entityId: npcB.entityId,
          amount: 40,
          sourceEntityId: npcA.entityId,
          tags: ['aoe']
        }
      ]
    };
    const afterClassicNpcHit = processReputationOnDamageEvents(classicNpcState, classicEventStart);
    expect(isHostile(afterClassicNpcHit, npcB.entityId, npcA.entityId)).toBe(false);

    // D&D 3.5e Cartridge matrix: mindless -> 0; LG resilient light hit -> 0; CE aggressive severe repeat hit -> high (> 0.9)
    const ceNpc = spawnActor(dndState, {
      name: 'ChaoticRaider',
      x: 11,
      y: 10,
      factionId: 'monsters',
      attitude: 'hostile',
      hp: 40
    });
    let matrixState = ceNpc.state;
    matrixState = setDnD35EntityData(matrixState, ceNpc.entityId, {
      ...getDnD35EntityData(matrixState, ceNpc.entityId),
      alignment: 'CE',
      abilityScores: {
        ...getDnD35EntityData(matrixState, ceNpc.entityId).abilityScores,
        int: { base: 10 }
      }
    });
    matrixState = addComponent(matrixState, ceNpc.entityId, {
      type: ComponentType.Memory,
      factionStandings: {},
      grudges: [],
      facts: [],
      facets: { aggression: 85, cruelty: 80, resilience: 20 },
      knowledge: {},
      moodTier: CanonicalMoodTier.Stressed
    } as MemoryComponent);

    const ceHighChance = evaluateDnD35eNpcFriendlyFireInfightingChance(matrixState, {
      attackerId: wizId,
      victimId: ceNpc.entityId,
      damageAmount: 24,
      damageRatio: 0.6,
      priorHitsFromAttacker: 1
    });
    expect(ceHighChance).toBeGreaterThanOrEqual(0.9);

    const mindlessState = setDnD35EntityData(matrixState, ceNpc.entityId, {
      ...getDnD35EntityData(matrixState, ceNpc.entityId),
      abilityScores: {
        ...getDnD35EntityData(matrixState, ceNpc.entityId).abilityScores,
        int: { base: null }
      }
    });
    expect(
      evaluateDnD35eNpcFriendlyFireInfightingChance(mindlessState, {
        attackerId: wizId,
        victimId: ceNpc.entityId,
        damageAmount: 24,
        damageRatio: 0.6,
        priorHitsFromAttacker: 2
      })
    ).toBe(0);

    // H. Dead companion (with DeathComponent attached) does NOT emit corpse betrayal bark
    let deadCompState = addComponent(dndState, ally.entityId, {
      type: ComponentType.Death,
      killerId: wizId
    });
    const deadEvtStart = deadCompState.events.length;
    deadCompState = {
      ...deadCompState,
      events: [
        ...deadCompState.events,
        {
          type: GameEventType.EntityDamaged,
          entityId: ally.entityId,
          amount: 120,
          sourceEntityId: wizId,
          tags: ['aoe']
        }
      ]
    };
    const afterDeadComp = processReputationOnDamageEvents(deadCompState, deadEvtStart);
    expect(afterDeadComp.visualEffects.some((fx) => fx.content === FF_BARK_BETRAYAL || fx.content === FF_BARK_STRIKE_1)).toBe(false);

    // I. Campaign Editor ZodNativeEnum default builder returns valid enum string for FriendlyFirePolicy
    const defaultPolicy = buildDefaultValueForZodSchema(CombatRulesConfigSchema.shape.friendlyFirePolicy);
    expect(Object.values(FriendlyFirePolicy)).toContain(defaultPolicy as FriendlyFirePolicy);
    expect(classicPlayer).toBeDefined();
  });
});
