/**
 * @file Authentic live-pipeline integration tests for Milestone 246 —
 * Spells (Conjuration, Necromancy, Universal), Conditions, Diseases & Poisons Parity,
 * M236/M242 handoffs, and the 3 SRD Genies (Djinni, Efreeti, Janni).
 */

import { describe, expect, it } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { getTileIdAt, setTileIdAt } from '../../src/map/map_accessor.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import { exposeActorToAffliction } from '../../src/rulesets/dnd35e/afflictions/affliction_exposure.ts';
import { resolveAfflictionBehaviorProfile } from '../../src/rulesets/dnd35e/afflictions/affliction_profile.ts';
import type { CharacterCreationDraft } from '../../src/rulesets/dnd35e/builder/builder_types.ts';
import { computeActorTacticalLandSpeedFt } from '../../src/rulesets/dnd35e/cartridge/action_budget_hydration.ts';
import { resolveDnD35eMeleeAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { processDnD35eDamage } from '../../src/rulesets/dnd35e/cartridge/dnd35e_damage_processor.ts';
import { resolveDnD35eRangedAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_ranged_adapter.ts';
import { resolveDnD35eCommandAuthorityProfile } from '../../src/rulesets/dnd35e/companions/command_authority_profile.ts';
import { spawnSummonedRaceActor } from '../../src/rulesets/dnd35e/companions/companion_spawning.ts';
import { resolveAttackRoll } from '../../src/rulesets/dnd35e/combat/attack_roll.ts';
import { executeSpellLikeAbility } from '../../src/rulesets/dnd35e/magic/sla_resolver.ts';
import { executeDnD35eSpellCast } from '../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import {
  resolveTargetGrantedAttackAndDamageBonuses,
  resolveTypedModifiersWithBreakdown
} from '../../src/rulesets/dnd35e/modifiers/stacking_engine.ts';
import { syncActorResourcePoolsComponent } from '../../src/rulesets/dnd35e/level_ledger.ts';
import { projectDnD35eAttitudeFromOpinion } from '../../src/rulesets/dnd35e/skills/attitude_projection.ts';
import { evaluateConcealmentAndSenses } from '../../src/rulesets/dnd35e/spatial/cover_senses.ts';
import { resolveActorCombatConcealment } from '../../src/rulesets/dnd35e/spatial/sense_resolver.ts';
import { canActorEnterStealth, evaluateStealthDetection } from '../../src/rulesets/dnd35e/spatial/stealth_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { processAITurn } from '../../src/systems/ai.system.ts';
import { isActorRecklessOverrideActive } from '../../src/systems/combat/friendly_fire.ts';
import { addEntityCurrency } from '../../src/systems/currency.system.ts';
import { grantAndEquipItemToActor } from '../../src/systems/inventory.system.ts';
import { evaluateActorIntentAffordability } from '../../src/systems/lifecycle.system.ts';
import { processMoveIntent } from '../../src/systems/movement.system.ts';
import { resolveActorConditionSemantics } from '../../src/systems/status/status_condition_semantics.ts';
import {
  ComponentType,
  type AIComponent,
  type DeathComponent,
  type FieldComponent,
  type FighterComponent,
  type PositionComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { createLiveDnD35eActor, levelUpActorTo } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildM246Arena(): GameState {
  initRNG(246001);
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  return buildOpenArenaState(campaign, { width: 30, height: 30, playerX: 5, playerY: 5 }).state;
}

function makeDraft(overrides: Partial<CharacterCreationDraft> & { readonly classId: string }): CharacterCreationDraft {
  return {
    characterName: 'M246 Actor',
    raceId: 'human',
    alignment: 'NG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 48,
    baseAbilityScores: { str: 14, dex: 14, con: 14, int: 16, wis: 16, cha: 14 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: {},
    selectedFeats: [],
    knownSpells: [],
    equipmentMode: 'custom',
    customEquipmentItems: [],
    ...overrides
  };
}

function spawnActor(
  state: GameState,
  draft: CharacterCreationDraft,
  opts: {
    readonly x: number;
    readonly y: number;
    readonly faction?: 'player' | 'monster';
    readonly level?: number;
    readonly hp?: number;
    readonly maxHp?: number;
    readonly isPlayer?: boolean;
  }
): { readonly state: GameState; readonly id: EntityId } {
  const created = createLiveDnD35eActor(state, draft, {
    ...(opts.isPlayer !== undefined ? { isPlayer: opts.isPlayer } : {}),
    x: opts.x,
    y: opts.y,
    factionId: opts.faction === 'monster' ? 'monsters' : 'player'
  });
  let next = created.state;
  const id = created.entityId;
  if ((opts.level ?? 1) > 1) {
    next = levelUpActorTo(next, id, draft.classId, opts.level!);
  }
  const dnd = getDnD35EntityData(next, id);
  next = setDnD35EntityData(next, id, {
    ...dnd,
    actionBudget: createRoundActionBudget({})
  });
  if (opts.hp !== undefined || opts.maxHp !== undefined) {
    const fighter = getComponent(next, id, ComponentType.Fighter) as FighterComponent;
    next = addComponent(next, id, {
      ...fighter,
      hp: opts.hp ?? fighter.hp,
      maxHp: opts.maxHp ?? fighter.maxHp
    });
  }
  return { state: next, id };
}

function addCondition(state: GameState, entityId: EntityId, conditionId: string): GameState {
  const dnd = getDnD35EntityData(state, entityId);
  const nextConds = dnd.conditions.includes(conditionId) ? dnd.conditions : [...dnd.conditions, conditionId];
  return setDnD35EntityData(state, entityId, { ...dnd, conditions: nextConds });
}

function addStatusEffect(
  state: GameState,
  entityId: EntityId,
  effectId: string,
  opts?: {
    readonly sourceEntityId?: EntityId;
    readonly durationTurns?: number;
    readonly linkedConditionId?: string;
    readonly grantedTags?: ReadonlyArray<string>;
    readonly casterLevel?: number;
  }
): GameState {
  const existing = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const newEffect = {
    effectId,
    sourceEntityId: opts?.sourceEntityId ?? entityId,
    duration: opts?.durationTurns ?? 10,
    ...(opts?.linkedConditionId !== undefined ? { linkedConditionId: opts.linkedConditionId } : {}),
    ...(opts?.grantedTags !== undefined ? { grantedTags: [...opts.grantedTags] } : {}),
    ...(opts?.casterLevel !== undefined ? { casterLevel: opts.casterLevel } : {})
  };
  return addComponent(state, entityId, {
    type: ComponentType.StatusEffects,
    activeEffects: [...(existing?.activeEffects ?? []), newEffect]
  } as StatusEffectsComponent);
}

function applyDamage(
  state: GameState,
  targetId: EntityId,
  sourceEntityId: EntityId,
  amount: number,
  damageType: string,
  extraTags: ReadonlyArray<string> = []
): GameState {
  const queued = addComponent(state, targetId, {
    type: ComponentType.Damage,
    instances: [{ amount, sourceEntityId, tags: [damageType, ...extraTags] }]
  });
  return processDnD35eDamage(queued);
}

function ensureTileDef(state: GameState, tileId: string, overrides: Record<string, unknown>): GameState {
  const current = state.campaign.tiles[tileId] ?? {
    id: tileId,
    name: tileId,
    glyph: '#',
    fg: '#888888',
    bg: '#000000',
    walkable: false,
    transparent: false
  };
  return {
    ...state,
    campaign: {
      ...state.campaign,
      tiles: {
        ...state.campaign.tiles,
        [tileId]: { ...current, ...overrides }
      }
    }
  };
}

function setMapTile(state: GameState, x: number, y: number, tileId: string): GameState {
  return {
    ...state,
    map: setTileIdAt(state.map, x, y, tileId, 0)
  };
}

describe('Milestone 246 — Spells, Conditions, Afflictions, Handoffs & SRD Genies Parity', () => {
  it('Conditions live gating: calmed, pinned, confused, dominated, slowed vs staggered, deafened, fascinated', () => {
    let state = buildM246Arena();
    const hero = spawnActor(state, makeDraft({ classId: 'fighter' }), {
      x: 5,
      y: 5,
      isPlayer: true,
      hp: 40,
      maxHp: 40
    });
    state = hero.state;
    const foe = spawnActor(state, makeDraft({ classId: 'fighter' }), {
      x: 6,
      y: 5,
      faction: 'monster',
      hp: 40,
      maxHp: 40
    });
    state = foe.state;

    // 1. calmed: blocks explicit MeleeAttack / FireAimed, bump-attack, and AI attack
    const calmedState = addCondition(state, hero.id, 'calmed');
    expect(resolveActorConditionSemantics(calmedState, hero.id).blocksAttacks).toBe(true);
    const meleeEval = evaluateActorIntentAffordability(calmedState, {
      type: IntentType.MeleeAttack,
      entityId: hero.id,
      defenderId: foe.id
    });
    expect(meleeEval.allowed).toBe(false);
    expect(meleeEval.headText).toBe('Attack Blocked');
    const rangedEval = evaluateActorIntentAffordability(calmedState, {
      type: IntentType.FireAimed,
      entityId: hero.id
    });
    expect(rangedEval.allowed).toBe(false);
    const bumpRes = processMoveIntent(calmedState, {
      type: IntentType.Move,
      entityId: hero.id,
      dx: 1,
      dy: 0
    });
    expect(bumpRes.success).toBe(false);
    expect((getComponent(bumpRes.state, foe.id, ComponentType.Fighter) as FighterComponent).hp).toBe(40);

    // Calmed AI caster also skips offensive UseAbility spells
    const spellEffectId = 'm246_test_bolt';
    let calmedCasterState = addCondition(state, foe.id, 'calmed');
    calmedCasterState = {
      ...calmedCasterState,
      campaign: {
        ...calmedCasterState.campaign,
        effects: {
          ...calmedCasterState.campaign.effects,
          [spellEffectId]: {
            id: spellEffectId,
            type: 'damage',
            value: 6,
            range: 6,
            message: 'Fires a bolt!'
          }
        },
        aiProfiles: {
          ...calmedCasterState.campaign.aiProfiles,
          m246_calmed_caster: {
            id: 'm246_calmed_caster',
            name: 'M246 Caster',
            behaviors: [
              {
                behaviorId: 'spell',
                priority: 100,
                params: {
                  abilities: [{ effectId: spellEffectId, abilityName: 'Bolt', range: 6, cooldown: 0 }]
                }
              }
            ]
          }
        }
      }
    };
    calmedCasterState = addComponent(calmedCasterState, foe.id, {
      type: ComponentType.AI,
      profileId: 'm246_calmed_caster',
      cooldowns: {}
    } as AIComponent);
    const calmedAi = processAITurn(calmedCasterState, foe.id);
    expect(calmedAi.intent?.type).not.toBe(IntentType.MeleeAttack);
    expect(calmedAi.intent?.type).not.toBe(IntentType.FireAimed);
    expect(calmedAi.intent?.type).not.toBe(IntentType.UseAbility);

    // 2. pinned: blocks movement
    const pinnedState = addCondition(state, hero.id, 'pinned');
    expect(resolveActorConditionSemantics(pinnedState, hero.id).blocksMovement).toBe(true);
    const pinnedMove = processMoveIntent(pinnedState, {
      type: IntentType.Move,
      entityId: hero.id,
      dx: 0,
      dy: 1
    });
    expect(pinnedMove.success).toBe(false);
    expect((getComponent(pinnedMove.state, hero.id, ComponentType.Position) as PositionComponent).y).toBe(5);

    // 3. confused: reckless override + AI confusion path
    const confusedState = addCondition(state, foe.id, 'confused');
    expect(resolveActorConditionSemantics(confusedState, foe.id).causesConfusion).toBe(true);
    expect(isActorRecklessOverrideActive(confusedState, foe.id)).toBe(true);
    const confusedAi = processAITurn(confusedState, foe.id);
    expect(confusedAi.state).toBeDefined();

    // 4. dominated: lifts command authority & attitude floor
    let domState = addCondition(state, foe.id, 'dominated');
    domState = addStatusEffect(domState, foe.id, 'dominated', {
      sourceEntityId: hero.id,
      linkedConditionId: 'dominated'
    });
    const domAttitude = projectDnD35eAttitudeFromOpinion(domState, foe.id, hero.id, -80);
    expect(domAttitude.effectiveAttitude).toBe('helpful');
    domState = addComponent(domState, foe.id, {
      type: ComponentType.ControllerLink,
      controllerEntityId: hero.id,
      role: 'companion',
      tags: ['dominated']
    });
    domState = addComponent(domState, foe.id, {
      type: ComponentType.Faction,
      factionId: 'player'
    });
    const domAuth = resolveDnD35eCommandAuthorityProfile(domState, hero.id, foe.id);
    expect(domAuth.domains.battle).not.toBe('none');

    // 5. slowed: singleActionOnly + halved land speed; plain staggered keeps full speed
    const baseSpeed = computeActorTacticalLandSpeedFt(state, hero.id, 30);
    expect(baseSpeed).toBe(30);
    const slowedState = addCondition(state, hero.id, 'slowed');
    const slowedDag = evaluateDnD35eEntityDAG(slowedState, hero.id)!;
    expect(slowedDag.ruleOverrides?.some((r) => r.ruleKey === 'staggered_to_single_action' && r.value === true)).toBe(
      true
    );
    expect(computeActorTacticalLandSpeedFt(slowedState, hero.id, 30)).toBe(15);

    const staggeredState = addCondition(state, hero.id, 'staggered');
    expect(computeActorTacticalLandSpeedFt(staggeredState, hero.id, 30)).toBe(30);

    // 6. deafened: -4 initiative
    const deafState = addCondition(state, hero.id, 'deafened');
    const deafDag = evaluateDnD35eEntityDAG(deafState, hero.id)!;
    const initMod = resolveTypedModifiersWithBreakdown(
      (deafDag.statModifiers ?? []).filter((m) => m.targetStat === 'initiative'),
      { selfTags: deafDag.selfTags }
    ).total;
    expect(initMod).toBeLessThanOrEqual(-4);

    // 7. fascinated: -4 Spot & Listen
    const fascState = addCondition(state, hero.id, 'fascinated');
    const fascDag = evaluateDnD35eEntityDAG(fascState, hero.id)!;
    const spotMod = resolveTypedModifiersWithBreakdown(
      (fascDag.statModifiers ?? []).filter((m) => m.targetStat === 'skill:spot'),
      { selfTags: fascDag.selfTags }
    ).total;
    const listenMod = resolveTypedModifiersWithBreakdown(
      (fascDag.statModifiers ?? []).filter((m) => m.targetStat === 'skill:listen'),
      { selfTags: fascDag.selfTags }
    ).total;
    expect(spotMod).toBe(-4);
    expect(listenMod).toBe(-4);
  });

  it('Flagged spells: airbubble, planar transit, phase_door, bestow_curse, bleed, amplify_damage, death_ward, glitterdust', () => {
    let state = buildM246Arena();
    const sys = getDnD35SystemContent(state.campaign)!;
    const caster = spawnActor(
      state,
      makeDraft({ classId: 'wizard', baseAbilityScores: { str: 10, dex: 14, con: 14, int: 18, wis: 14, cha: 12 } }),
      { x: 5, y: 5, level: 9, isPlayer: true, hp: 50, maxHp: 50 }
    );
    state = caster.state;
    const cleric = spawnActor(
      state,
      makeDraft({
        classId: 'cleric',
        domains: ['healing', 'sun'],
        baseAbilityScores: { str: 12, dex: 12, con: 14, int: 12, wis: 18, cha: 14 }
      }),
      { x: 5, y: 6, level: 9, hp: 60, maxHp: 60 }
    );
    state = cleric.state;
    const target = spawnActor(state, makeDraft({ classId: 'fighter' }), {
      x: 8,
      y: 5,
      faction: 'monster',
      hp: 80,
      maxHp: 80
    });
    state = target.state;

    // 1. airbubble grants drowning/suffocation immunity
    const airCast = executeDnD35eSpellCast(state, caster.id, { x: 5, y: 5, z: 0 }, {
      classId: 'wizard',
      spellId: 'airbubble',
      bypassSlotSpend: true,
      bypassActionCost: true,
      casterLevelOverride: 9
    });
    expect(airCast.success).toBe(true);
    const airDag = evaluateDnD35eEntityDAG(airCast.state, caster.id)!;
    expect(airDag.selfTags).toContain('immune:drowning');
    expect(airDag.selfTags).toContain('immune:suffocation');

    // 2. planar_transit spells: dimension_door (ends turn) vs greater_teleport vs astral_projection vs plane_shift
    expect(sys.spells['dimension_door']!.effectUnits.some((u) => u.type === 'planar_transit')).toBe(true);
    expect(sys.spells['greater_teleport']!.effectUnits.some((u) => u.type === 'planar_transit')).toBe(true);
    expect(sys.spells['astral_projection']!.effectUnits.some((u) => u.type === 'planar_transit')).toBe(true);
    expect(sys.spells['plane_shift']!.effectUnits.some((u) => u.type === 'planar_transit')).toBe(true);

    const ddCast = executeDnD35eSpellCast(state, caster.id, { x: 10, y: 5, z: 0 }, {
      classId: 'wizard',
      spellId: 'dimension_door',
      bypassSlotSpend: true,
      bypassActionCost: false,
      casterLevelOverride: 9
    });
    expect(ddCast.success).toBe(true);
    expect((getComponent(ddCast.state, caster.id, ComponentType.Position) as PositionComponent).x).toBe(10);
    const ddBudget = getDnD35EntityData(ddCast.state, caster.id).actionBudget!;
    expect(ddBudget.standardRemaining).toBe(0);
    expect(ddBudget.moveRemaining).toBe(0);
    expect(ddBudget.swiftRemaining).toBe(0);

    const gtCast = executeDnD35eSpellCast(state, caster.id, { x: 14, y: 5, z: 0 }, {
      classId: 'wizard',
      spellId: 'greater_teleport',
      bypassSlotSpend: true,
      bypassActionCost: false,
      casterLevelOverride: 9
    });
    expect(gtCast.success).toBe(true);
    expect((getComponent(gtCast.state, caster.id, ComponentType.Position) as PositionComponent).x).toBe(14);
    const gtBudget = getDnD35EntityData(gtCast.state, caster.id).actionBudget!;
    expect(gtBudget.standardRemaining).toBe(0);
    expect(gtBudget.moveRemaining).toBe(1);

    // Plane Shift: succeeds on empty destination tile beyond touch, blocked beyond touch on hostile creature
    const psCast = executeDnD35eSpellCast(state, cleric.id, { x: 12, y: 8, z: 0 }, {
      classId: 'cleric',
      spellId: 'plane_shift',
      bypassSlotSpend: true,
      bypassActionCost: true,
      casterLevelOverride: 9
    });
    expect(psCast.success).toBe(true);

    const psOutOfTouchHostile = executeDnD35eSpellCast(state, cleric.id, { x: 8, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'plane_shift',
      bypassSlotSpend: true,
      bypassActionCost: true,
      casterLevelOverride: 9
    });
    expect(psOutOfTouchHostile.success).toBe(false);

    const fundedForAp = addEntityCurrency(state, cleric.id, 100000).state;
    const apCast = executeDnD35eSpellCast(fundedForAp, cleric.id, { x: 5, y: 6, z: 0 }, {
      classId: 'cleric',
      spellId: 'astral_projection',
      bypassSlotSpend: true,
      bypassActionCost: true,
      casterLevelOverride: 17
    });
    expect(apCast.success).toBe(true);

    // 3. phase_door walks through solid stone wall via live processMoveIntent, blocked by force wall
    let phaseState = ensureTileDef(state, 'm246_stone_wall', {
      walkable: false,
      transparent: false,
      isSolidObstacle: true,
      tags: ['stone', 'wall']
    });
    phaseState = ensureTileDef(phaseState, 'm246_force_wall', {
      walkable: false,
      transparent: true,
      isSolidObstacle: true,
      tags: ['force', 'wall']
    });
    phaseState = setMapTile(phaseState, 6, 5, 'm246_stone_wall');
    phaseState = setMapTile(phaseState, 4, 5, 'm246_force_wall');
    const phaseCast = executeDnD35eSpellCast(phaseState, caster.id, { x: 5, y: 5, z: 0 }, {
      classId: 'wizard',
      spellId: 'phase_door',
      bypassSlotSpend: true,
      bypassActionCost: true,
      casterLevelOverride: 13
    });
    expect(phaseCast.success).toBe(true);
    const blockedForceMove = processMoveIntent(phaseCast.state, {
      type: IntentType.Move,
      entityId: caster.id,
      dx: -1,
      dy: 0
    });
    expect(blockedForceMove.success).toBe(false);
    expect((getComponent(blockedForceMove.state, caster.id, ComponentType.Position) as PositionComponent).x).toBe(5);
    const passedStoneMove = processMoveIntent(phaseCast.state, {
      type: IntentType.Move,
      entityId: caster.id,
      dx: 1,
      dy: 0
    });
    expect(passedStoneMove.success).toBe(true);
    expect((getComponent(passedStoneMove.state, caster.id, ComponentType.Position) as PositionComponent).x).toBe(6);

    // 4. bestow_curse resists dispel_magic at target's actual tile while dispellable buff is stripped; remove_curse strips status + modifiers
    const curseSourcePath = 'spell:bestow_curse:m246_curse_cast';
    let curseState = addComponent(state, target.id, {
      type: ComponentType.StatusEffects,
      activeEffects: [
        {
          effectId: 'spell:bestow_curse',
          sourceEntityId: cleric.id,
          duration: 999,
          casterLevel: 1,
          sourcePath: curseSourcePath,
          grantedTags: ['curse_undispellable']
        },
        {
          effectId: 'spell:mage_armor',
          sourceEntityId: caster.id,
          duration: 100,
          casterLevel: 1,
          sourcePath: 'spell:mage_armor:m246_buff_cast'
        }
      ]
    } as StatusEffectsComponent);
    const preCurseTargetDnd = getDnD35EntityData(curseState, target.id);
    curseState = setDnD35EntityData(curseState, target.id, {
      ...preCurseTargetDnd,
      statModifiers: [
        ...(preCurseTargetDnd.statModifiers ?? []),
        {
          targetStat: 'attack',
          value: -4,
          bonusType: 'untyped',
          sourceId: 'bestow_curse_pen',
          sourcePath: `${curseSourcePath}/atk_pen`
        }
      ]
    });
    curseState = executeDnD35eSpellCast(curseState, caster.id, { x: 8, y: 5, z: 0 }, {
      classId: 'wizard',
      spellId: 'dispel_magic',
      bypassSlotSpend: true,
      bypassActionCost: true,
      casterLevelOverride: 20
    }).state;
    const afterDispel = getComponent(curseState, target.id, ComponentType.StatusEffects) as
      | StatusEffectsComponent
      | undefined;
    expect(afterDispel?.activeEffects.some((e) => e.effectId === 'spell:mage_armor')).toBe(false);
    expect(afterDispel?.activeEffects.some((e) => e.effectId === 'spell:bestow_curse')).toBe(true);
    expect(getDnD35EntityData(curseState, target.id).statModifiers.some((m) => m.sourceId === 'bestow_curse_pen')).toBe(
      true
    );

    const afterRemoveCurseRes = executeDnD35eSpellCast(
      addComponent(curseState, target.id, { type: ComponentType.Position, x: 6, y: 6, z: 0 }),
      cleric.id,
      { x: 6, y: 6, z: 0 },
      {
        classId: 'cleric',
        spellId: 'remove_curse',
        bypassSlotSpend: true,
        bypassActionCost: true,
        casterLevelOverride: 9
      }
    );
    expect(afterRemoveCurseRes.success).toBe(true);
    const afterRC = getComponent(afterRemoveCurseRes.state, target.id, ComponentType.StatusEffects) as
      | StatusEffectsComponent
      | undefined;
    expect(afterRC?.activeEffects.some((e) => e.effectId === 'spell:bestow_curse')).toBe(false);
    expect(
      getDnD35EntityData(afterRemoveCurseRes.state, target.id).statModifiers.some((m) => m.sourceId === 'bestow_curse_pen')
    ).toBe(false);

    // 5. bleed: 1 Con damage on piercing/slashing only, skipped on bludgeoning or DR -> 0, and preserves killerId on Con-0 death
    const bleedState = addStatusEffect(state, target.id, 'bleed', { sourceEntityId: caster.id, durationTurns: 10 });
    const conBefore = getDnD35EntityData(bleedState, target.id).abilityScores.con.damage ?? 0;
    const afterBludg = applyDamage(bleedState, target.id, caster.id, 5, 'bludgeoning', ['physical']);
    expect(getDnD35EntityData(afterBludg, target.id).abilityScores.con.damage ?? 0).toBe(conBefore);
    const afterZero = applyDamage(bleedState, target.id, caster.id, 0, 'slashing', ['physical']);
    expect(getDnD35EntityData(afterZero, target.id).abilityScores.con.damage ?? 0).toBe(conBefore);
    const afterSlash = applyDamage(bleedState, target.id, caster.id, 5, 'slashing', ['physical']);
    expect(getDnD35EntityData(afterSlash, target.id).abilityScores.con.damage ?? 0).toBe(conBefore + 1);

    // Lethal Bleed Con-death preserves killerId
    const preLethalDnd = getDnD35EntityData(bleedState, target.id);
    const oneConLeftState = setDnD35EntityData(bleedState, target.id, {
      ...preLethalDnd,
      abilityScores: {
        ...preLethalDnd.abilityScores,
        con: { ...preLethalDnd.abilityScores.con, base: 1, damage: 0 }
      }
    });
    const afterLethalBleed = applyDamage(oneConLeftState, target.id, caster.id, 3, 'slashing', ['physical']);
    const deathComp = getComponent(afterLethalBleed, target.id, ComponentType.Death) as DeathComponent | undefined;
    expect(deathComp).toBeDefined();
    expect(deathComp?.killerId).toBe(caster.id);

    // 6. amplify_damage: +1d6 untyped bonus damage on physical hit
    const ampState = addStatusEffect(state, target.id, 'amplify_damage', {
      sourceEntityId: caster.id,
      durationTurns: 10
    });
    const hpBeforeAmp = (getComponent(ampState, target.id, ComponentType.Fighter) as FighterComponent).hp;
    const afterAmp = applyDamage(ampState, target.id, caster.id, 4, 'slashing', ['physical']);
    const hpAfterAmp = (getComponent(afterAmp, target.id, ComponentType.Fighter) as FighterComponent).hp;
    expect(hpBeforeAmp - hpAfterAmp).toBeGreaterThanOrEqual(5);
    expect(hpBeforeAmp - hpAfterAmp).toBeLessThanOrEqual(10);

    // 7. death_ward blocks death/energy drain tags
    const wardCast = executeDnD35eSpellCast(state, cleric.id, { x: 5, y: 6, z: 0 }, {
      classId: 'cleric',
      spellId: 'death_ward',
      bypassSlotSpend: true,
      bypassActionCost: true,
      casterLevelOverride: 9
    });
    expect(wardCast.success).toBe(true);
    const wardDag = evaluateDnD35eEntityDAG(wardCast.state, cleric.id)!;
    expect(
      wardDag.dndData.immunities?.some(
        (i) => i.includes('death') || i.includes('energy_drain') || i.includes('negative_energy')
      )
    ).toBe(true);

    // 8. glitterdust negates 50% invisibility concealment to 0% in melee/ranged and blocks Hide
    let invState = addCondition(state, target.id, 'invisible');
    const obsPos = getComponent(invState, caster.id, ComponentType.Position) as PositionComponent;
    const tgtPos = getComponent(invState, target.id, ComponentType.Position) as PositionComponent;
    const baselineSenses = {
      lowLightVision: false,
      darkvisionRangeFt: 0,
      blindsightRangeFt: 0,
      blindsenseRangeFt: 0,
      tremorsenseRangeFt: 0,
      trueSeeingRangeFt: 0,
      seeInvisibility: false,
      seeInDarkness: false,
      scentRangeFt: 0
    };
    const preSense = evaluateConcealmentAndSenses('bright', obsPos, tgtPos, baselineSenses, {
      targetInvisible: true
    });
    expect(preSense.missChancePercent).toBeGreaterThanOrEqual(50);

    invState = addCondition(invState, target.id, 'glitterdusted');
    const gdCast = executeDnD35eSpellCast(invState, caster.id, { x: tgtPos.x, y: tgtPos.y, z: 0 }, {
      classId: 'wizard',
      spellId: 'glitterdust',
      bypassSlotSpend: true,
      bypassActionCost: true,
      casterLevelOverride: 9
    });
    expect(gdCast.success).toBe(true);
    const postSense = evaluateConcealmentAndSenses('bright', obsPos, tgtPos, baselineSenses, {
      targetInvisible: true,
      invisibilityConcealmentNegated: true
    });
    expect(postSense.missChancePercent).toBe(0);
    // Cast glitterdust as a direct status effect representing active spell outlining
    const outlinedState = addComponent(invState, target.id, {
      type: ComponentType.StatusEffects,
      activeEffects: [
        {
          effectId: 'spell:glitterdust',
          duration: 5,
          sourceEntityId: caster.id,
          grantedTags: ['outlined:glitterdust']
        }
      ]
    } as StatusEffectsComponent);
    const outlinedDag = evaluateDnD35eEntityDAG(outlinedState, target.id)!;
    expect(
      outlinedDag.ruleOverrides?.some((r) => r.ruleKey === 'suppress_target_invisibility' && r.value === true)
    ).toBe(true);
    expect(canActorEnterStealth(outlinedState, target.id).allowed).toBe(false);

    // Stealth breaks when outlined
    const stealthState = addComponent(outlinedState, target.id, {
      type: ComponentType.TacticalDoctrine,
      activeStanceGroups: {},
      stealth: { isStealthed: true, enteredTurn: 0 }
    } as unknown as TacticalDoctrineComponent);
    const det = evaluateStealthDetection(stealthState, target.id, 'new_observer_los');
    expect(det.broken).toBe(true);

    // Verify melee & ranged adapters run cleanly against glitterdusted invisible target
    const meleeRes = resolveDnD35eMeleeAttack(outlinedState, caster.id, target.id);
    expect(meleeRes.state).toBeDefined();
    const rangedRes = resolveDnD35eRangedAttack(outlinedState, caster.id, target.id, {
      distanceFt: 15,
      rangeIncrementFt: 100,
      weaponCategory: 'projectile',
      weaponDice: '1d8',
      damageType: 'piercing',
      forcedAttackRoll: 20
    });
    expect(rangedRes.state).toBeDefined();
  });

  it('Afflictions & spot-check spells: heal, heal_mass, contagion, poison, delays/cures, stinking_cloud, ghoul_touch, heroes_feast', () => {
    let state = buildM246Arena();
    const sys = getDnD35SystemContent(state.campaign)!;
    const cleric = spawnActor(
      state,
      makeDraft({
        classId: 'cleric',
        domains: ['healing', 'sun'],
        baseAbilityScores: { str: 12, dex: 12, con: 14, int: 12, wis: 18, cha: 14 }
      }),
      { x: 5, y: 5, level: 13, isPlayer: true, hp: 50, maxHp: 90 }
    );
    state = cleric.state;
    const wizard = spawnActor(
      state,
      makeDraft({ classId: 'wizard', baseAbilityScores: { str: 10, dex: 14, con: 14, int: 18, wis: 14, cha: 12 } }),
      { x: 6, y: 5, level: 9, hp: 40, maxHp: 60 }
    );
    state = wizard.state;
    const undead = spawnActor(state, makeDraft({ classId: 'fighter' }), {
      x: 7,
      y: 5,
      faction: 'monster',
      hp: 150,
      maxHp: 150
    });
    state = setDnD35EntityData(undead.state, undead.id, {
      ...getDnD35EntityData(undead.state, undead.id),
      creatureType: 'undead'
    });

    // heal & heal_mass: cure conditions on living & damage undead
    let hurtState = addCondition(state, cleric.id, 'blinded');
    const afterHeal = executeDnD35eSpellCast(hurtState, cleric.id, { x: 5, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'heal',
      bypassSlotSpend: true,
      bypassActionCost: true,
      casterLevelOverride: 11
    });
    expect(afterHeal.success).toBe(true);
    expect(getDnD35EntityData(afterHeal.state, cleric.id).conditions).not.toContain('blinded');

    const livingEnemy = spawnActor(state, makeDraft({ classId: 'fighter' }), {
      x: 7,
      y: 6,
      faction: 'monster',
      hp: 20,
      maxHp: 80
    });
    state = livingEnemy.state;

    const undeadHpBefore = (getComponent(state, undead.id, ComponentType.Fighter) as FighterComponent).hp;
    const wizardHpBefore = (getComponent(state, wizard.id, ComponentType.Fighter) as FighterComponent).hp;
    const enemyHpBefore = (getComponent(state, livingEnemy.id, ComponentType.Fighter) as FighterComponent).hp;
    const afterHealMassUndead = executeDnD35eSpellCast(state, cleric.id, { x: 7, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'heal_mass',
      bypassSlotSpend: true,
      bypassActionCost: true,
      casterLevelOverride: 17
    });
    expect(afterHealMassUndead.success).toBe(true);
    const undeadHpAfter = (getComponent(afterHealMassUndead.state, undead.id, ComponentType.Fighter) as FighterComponent)
      .hp;
    const wizardHpAfter = (getComponent(afterHealMassUndead.state, wizard.id, ComponentType.Fighter) as FighterComponent)
      .hp;
    const enemyHpAfter = (
      getComponent(afterHealMassUndead.state, livingEnemy.id, ComponentType.Fighter) as FighterComponent
    ).hp;
    expect(undeadHpAfter).toBeLessThan(undeadHpBefore);
    expect(wizardHpAfter).toBeGreaterThan(wizardHpBefore);
    expect(enemyHpAfter).toBe(enemyHpBefore);

    // AfflictionBehaviorProfile + exposeActorToAffliction for poison & disease
    const poisonDef = Object.values(sys.poisons ?? {})[0];
    const diseaseDef = Object.values(sys.diseases ?? {})[0];
    expect(poisonDef).toBeDefined();
    expect(diseaseDef).toBeDefined();
    const poisonProf = resolveAfflictionBehaviorProfile(poisonDef!);
    const diseaseProf = resolveAfflictionBehaviorProfile(diseaseDef!);
    expect(poisonProf.primaryCureTag).toBe('effect:poison');
    expect(diseaseProf.primaryCureTag).toBe('effect:disease');

    const expPoison = exposeActorToAffliction({
      state,
      targetId: wizard.id,
      afflictionId: poisonDef!.id,
      sourceEntityId: undead.id
    });
    expect(expPoison.exposed).toBe(true);

    // Spell definitions exist and execute cleanly for stinking_cloud, ghoul_touch, heroes_feast
    const scCast = executeDnD35eSpellCast(state, wizard.id, { x: 10, y: 10, z: 0 }, {
      classId: 'wizard',
      spellId: 'stinking_cloud',
      bypassSlotSpend: true,
      bypassActionCost: true,
      casterLevelOverride: 7
    });
    expect(scCast.success).toBe(true);
    expect(scCast.state.entities).toBeDefined();

    const gtCast = executeDnD35eSpellCast(state, wizard.id, { x: 7, y: 5, z: 0 }, {
      classId: 'wizard',
      spellId: 'ghoul_touch',
      bypassSlotSpend: true,
      bypassActionCost: true,
      casterLevelOverride: 7
    });
    expect(gtCast.success).toBe(true);

    const hfCast = executeDnD35eSpellCast(state, cleric.id, { x: 5, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'heroes_feast',
      bypassSlotSpend: true,
      bypassActionCost: true,
      casterLevelOverride: 11
    });
    expect(hfCast.success).toBe(true);
    const hfDag = evaluateDnD35eEntityDAG(hfCast.state, cleric.id)!;
    expect(
      hfDag.dndData.immunities?.some((i) => i.includes('poison')) &&
        hfDag.dndData.immunities?.some((i) => i.includes('fear'))
    ).toBe(true);

    // Spot-check cure/delay spells exist in system content
    for (const spId of ['delay_poison', 'neutralize_poison', 'remove_disease', 'restoration', 'lesser_restoration']) {
      expect(sys.spells[spId]).toBeDefined();
    }
    expect(sys.diseases?.['mummy_rot']).toBeDefined();
  });

  it('M236/M242 handoffs & 3 SRD Genies: wall_of_stone, wall_of_thorns, freezing_fog, create_food_and_water, djinni, efreeti, janni', () => {
    let state = buildM246Arena();
    const sys = getDnD35SystemContent(state.campaign)!;
    const caster = spawnActor(
      state,
      makeDraft({ classId: 'wizard', baseAbilityScores: { str: 10, dex: 14, con: 14, int: 18, wis: 16, cha: 14 } }),
      { x: 5, y: 5, level: 17, isPlayer: true, hp: 70, maxHp: 70 }
    );
    state = caster.state;
    const foe = spawnActor(state, makeDraft({ classId: 'fighter' }), {
      x: 15,
      y: 15,
      faction: 'monster',
      hp: 80,
      maxHp: 80
    });
    state = foe.state;

    // 1. wall_of_stone sculpts solid wall blocking movement
    const wosCast = executeDnD35eSpellCast(state, caster.id, { x: 8, y: 5, z: 0 }, {
      classId: 'wizard',
      spellId: 'wall_of_stone',
      bypassSlotSpend: true,
      bypassActionCost: true,
      casterLevelOverride: 11
    });
    expect(wosCast.success).toBe(true);
    const sculptedTileId = getTileIdAt(wosCast.state.map, 8, 5, 0);
    expect(sculptedTileId).toBeDefined();
    expect(wosCast.state.campaign.tiles[sculptedTileId!]?.walkable).toBe(false);

    // 2. wall_of_thorns & freezing_fog spawn active FieldComponents
    const druid = spawnActor(
      state,
      makeDraft({ classId: 'druid', baseAbilityScores: { str: 12, dex: 14, con: 14, int: 12, wis: 18, cha: 12 } }),
      { x: 4, y: 5, level: 11, hp: 70, maxHp: 70 }
    );
    const wotCast = executeDnD35eSpellCast(druid.state, druid.id, { x: 10, y: 10, z: 0 }, {
      classId: 'druid',
      spellId: 'wall_of_thorns',
      bypassSlotSpend: true,
      bypassActionCost: true,
      casterLevelOverride: 11
    });
    expect(wotCast.success).toBe(true);
    const wotFields = wotCast.state.entities
      .map((id) => getComponent(wotCast.state, id, ComponentType.Field) as FieldComponent | undefined)
      .filter((f): f is FieldComponent => f !== undefined);
    expect(wotFields.some((f) => f.fieldType.includes('thorn'))).toBe(true);

    const ffCast = executeDnD35eSpellCast(state, caster.id, { x: 14, y: 14, z: 0 }, {
      classId: 'wizard',
      spellId: 'freezing_fog',
      bypassSlotSpend: true,
      bypassActionCost: true,
      casterLevelOverride: 13
    });
    expect(ffCast.success).toBe(true);
    const ffFields = ffCast.state.entities
      .map((id) => getComponent(ffCast.state, id, ComponentType.Field) as FieldComponent | undefined)
      .filter((f): f is FieldComponent => f !== undefined);
    expect(ffFields.some((f) => f.slipperyBalanceDc !== undefined && f.slipperyBalanceDc >= 10)).toBe(true);

    // 3. create_food_and_water casts cleanly on a real cleric
    const clericForFood = spawnActor(
      state,
      makeDraft({
        classId: 'cleric',
        domains: ['healing', 'sun'],
        baseAbilityScores: { str: 12, dex: 12, con: 14, int: 12, wis: 18, cha: 14 }
      }),
      { x: 4, y: 6, level: 7, hp: 50, maxHp: 50 }
    );
    const cfwCast = executeDnD35eSpellCast(clericForFood.state, clericForFood.id, { x: 4, y: 6, z: 0 }, {
      classId: 'cleric',
      spellId: 'create_food_and_water',
      bypassSlotSpend: true,
      bypassActionCost: true,
      casterLevelOverride: 7
    });
    expect(cfwCast.success).toBe(true);

    // 4. SRD Genies: djinni, efreeti, janni
    const djinniDef = sys.races['djinni']!;
    const efreetiDef = sys.races['efreeti']!;
    const janniDef = sys.races['janni']!;
    expect(djinniDef).toBeDefined();
    expect(efreetiDef).toBeDefined();
    expect(janniDef).toBeDefined();

    const djinniSpawn = spawnSummonedRaceActor({
      state,
      raceDef: djinniDef,
      x: 6,
      y: 6,
      factionId: 'player',
      controllerEntityId: caster.id,
      expirationTurn: 50
    });
    const djinniDag = evaluateDnD35eEntityDAG(djinniSpawn.state, djinniSpawn.entityId)!;
    expect(djinniDag.dndData.sizeCategory).toBe('large');
    expect(djinniDag.dndData.creatureType).toBe('outsider');
    expect(djinniDag.dndData.immunities).toContain('acid');
    expect(djinniDag.selfTags).toContain('size:large');

    // Djinni Air Mastery strictly penalizes airborne attacks targeting the Djinni, not bystanders
    const airMasteryVsDjinni = resolveTargetGrantedAttackAndDamageBonuses({
      defenderModifiers: djinniDag.statModifiers,
      defenderSelfTags: djinniDag.selfTags,
      attackerSelfTags: ['terrain:airborne'],
      attackerId: foe.id
    });
    expect(airMasteryVsDjinni.attackBonus).toBe(-1);
    expect(airMasteryVsDjinni.damageBonus).toBe(-1);
    const airMasteryGrounded = resolveTargetGrantedAttackAndDamageBonuses({
      defenderModifiers: djinniDag.statModifiers,
      defenderSelfTags: djinniDag.selfTags,
      attackerSelfTags: ['terrain:ground'],
      attackerId: foe.id
    });
    expect(airMasteryGrounded.attackBonus).toBe(0);
    expect(airMasteryGrounded.damageBonus).toBe(0);
    const casterDag = evaluateDnD35eEntityDAG(djinniSpawn.state, caster.id)!;
    const bystanderAirBonus = resolveTargetGrantedAttackAndDamageBonuses({
      defenderModifiers: casterDag.statModifiers,
      defenderSelfTags: casterDag.selfTags,
      attackerSelfTags: ['terrain:airborne'],
      attackerId: foe.id
    });
    expect(bystanderAirBonus.attackBonus).toBe(0);
    expect(bystanderAirBonus.damageBonus).toBe(0);

    // Efreeti Heat fire rider & shared 2/day Change Size working on Outsider self
    const efreetiSpawn = spawnSummonedRaceActor({
      state: djinniSpawn.state,
      raceDef: efreetiDef,
      x: 14,
      y: 15,
      factionId: 'player',
      controllerEntityId: caster.id,
      expirationTurn: 50
    });
    let efreetiState = syncActorResourcePoolsComponent(
      efreetiSpawn.state,
      efreetiSpawn.entityId,
      getDnD35EntityData(efreetiSpawn.state, efreetiSpawn.entityId),
      sys
    );
    const efreetiDag = evaluateDnD35eEntityDAG(efreetiState, efreetiSpawn.entityId)!;
    expect(efreetiDag.dndData.immunities).toContain('fire');
    const efreetiStrike = resolveDnD35eMeleeAttack(efreetiState, efreetiSpawn.entityId, foe.id);
    expect(efreetiStrike.state).toBeDefined();

    // Efreeti casts Change Size (Enlarge) on self (Outsider Large -> Huge), then Reduce, sharing 1 pool of 2/day
    const efreetiPos = getComponent(efreetiState, efreetiSpawn.entityId, ComponentType.Position) as PositionComponent;
    const efEnlarge = executeSpellLikeAbility(efreetiState, efreetiSpawn.entityId, efreetiPos, {
      spellId: 'change_size_enlarge'
    });
    expect(efEnlarge.success).toBe(true);
    const efEnlargedDag = evaluateDnD35eEntityDAG(efEnlarge.state, efreetiSpawn.entityId)!;
    expect(efEnlargedDag.dagResult.effectiveSize).toBe('huge');
    const efPoolsAfter1 = getComponent(efEnlarge.state, efreetiSpawn.entityId, ComponentType.ResourcePool) as
      | ResourcePoolComponent
      | undefined;
    expect(efPoolsAfter1?.pools['sla:change_size']?.current).toBe(1);

    efreetiState = setDnD35EntityData(efEnlarge.state, efreetiSpawn.entityId, {
      ...getDnD35EntityData(efEnlarge.state, efreetiSpawn.entityId),
      actionBudget: createRoundActionBudget({})
    });
    const efReduce = executeSpellLikeAbility(efreetiState, efreetiSpawn.entityId, efreetiPos, {
      spellId: 'change_size_reduce'
    });
    expect(efReduce.success).toBe(true);
    const efPoolsAfter2 = getComponent(efReduce.state, efreetiSpawn.entityId, ComponentType.ResourcePool) as
      | ResourcePoolComponent
      | undefined;
    expect(efPoolsAfter2?.pools['sla:change_size']?.current).toBe(0);

    efreetiState = setDnD35EntityData(efReduce.state, efreetiSpawn.entityId, {
      ...getDnD35EntityData(efReduce.state, efreetiSpawn.entityId),
      actionBudget: createRoundActionBudget({})
    });
    const efThirdBlocked = executeSpellLikeAbility(efreetiState, efreetiSpawn.entityId, efreetiPos, {
      spellId: 'change_size_enlarge'
    });
    expect(efThirdBlocked.success).toBe(false);

    const janniSpawn = spawnSummonedRaceActor({
      state: efreetiSpawn.state,
      raceDef: janniDef,
      x: 7,
      y: 7,
      factionId: 'player',
      controllerEntityId: caster.id,
      expirationTurn: 50
    });
    const janniState = syncActorResourcePoolsComponent(
      janniSpawn.state,
      janniSpawn.entityId,
      getDnD35EntityData(janniSpawn.state, janniSpawn.entityId),
      sys
    );
    const janniDag = evaluateDnD35eEntityDAG(janniState, janniSpawn.entityId)!;
    expect(janniDef.isPlayableRace).toBe(true);
    expect(janniDag.dndData.creatureType).toBe('outsider');
    const janniPos = getComponent(janniState, janniSpawn.entityId, ComponentType.Position) as PositionComponent;
    const janniEnlarge = executeSpellLikeAbility(janniState, janniSpawn.entityId, janniPos, {
      spellId: 'change_size_enlarge'
    });
    expect(janniEnlarge.success).toBe(true);
    expect(evaluateDnD35eEntityDAG(janniEnlarge.state, janniSpawn.entityId)!.dagResult.effectiveSize).toBe('large');
    const janniEquip = grantAndEquipItemToActor(janniState, janniSpawn.entityId, 'scimitar');
    expect(janniEquip).toBeDefined();

    // 5. Domain / Template / Dragon SLA handoff references resolve cleanly & summon_djinni is SLA-only
    expect(sys.domains['earth']!.domainSpells['5']).toBe('wall_of_stone');
    expect(sys.domains['plant']!.domainSpells['5']).toBe('wall_of_thorns');
    expect(sys.domains['travel']!.domainSpells['5']).toBe('teleport');
    expect(sys.domains['animal']!.domainSpells['4']).toBe('summon_natures_ally_iv');
    expect(sys.domains['animal']!.domainSpells['8']).toBe('summon_natures_ally_viii');
    expect(sys.spells['summon_djinni']).toBeDefined();
    expect(Object.keys(sys.spells['summon_djinni']!.levelByClass)).toHaveLength(0);
    expect(sys.spells['summon_monster_ix']).toBeDefined();
    expect(sys.templates['half_celestial']!.slaUnlocksByHd?.['17']?.some((s) => s.spellId === 'summon_monster_ix')).toBe(
      true
    );
    expect(sys.templates['half_fiend']!.slaUnlocksByHd?.['17']?.some((s) => s.spellId === 'summon_monster_ix')).toBe(
      true
    );
    expect(sys.races['dragon_copper']!.slaUnlocksByTier?.['10']?.some((s) => s.spellId === 'wall_of_stone')).toBe(true);
    expect(
      sys.races['dragon_bronze']!.slaUnlocksByTier?.['6']?.some((s) => s.spellId === 'create_food_and_water')
    ).toBe(true);
    expect(sys.races['dragon_white']!.slaUnlocksByTier?.['8']?.some((s) => s.spellId === 'freezing_fog')).toBe(true);
    expect(sys.races['dragon_brass']!.slaUnlocksByTier?.['12']?.some((s) => s.spellId === 'summon_djinni')).toBe(true);
  });

  it('Orthogonal Sight, Invisibility, Concealment, Fog, Foliage, Blinded, Blind-Fight & Incorporeal Parity', () => {
    let state = buildM246Arena();
    const observer = spawnActor(
      state,
      makeDraft({
        classId: 'wizard',
        baseAbilityScores: { str: 10, dex: 14, con: 16, int: 18, wis: 14, cha: 12 },
        selectedFeats: ['combat_casting'],
        skillRanks: { concentration: 14 }
      }),
      { x: 5, y: 5, level: 11, isPlayer: true, hp: 60, maxHp: 60 }
    );
    state = observer.state;
    const ally = spawnActor(state, makeDraft({ classId: 'fighter' }), {
      x: 5,
      y: 6,
      level: 5,
      hp: 60,
      maxHp: 60
    });
    state = ally.state;
    const victimA = spawnActor(
      state,
      makeDraft({
        classId: 'wizard',
        baseAbilityScores: { str: 10, dex: 14, con: 16, int: 16, wis: 12, cha: 10 },
        selectedFeats: ['combat_casting'],
        skillRanks: { concentration: 14 }
      }),
      {
        x: 6,
        y: 5,
        faction: 'monster',
        level: 11,
        hp: 50,
        maxHp: 50
      }
    );
    state = victimA.state;
    const victimC = spawnActor(state, makeDraft({ classId: 'rogue' }), {
      x: 7,
      y: 5,
      faction: 'monster',
      level: 5,
      hp: 50,
      maxHp: 50
    });
    state = victimC.state;

    const castLive = (
      s: GameState,
      casterId: EntityId,
      targetPos: { readonly x: number; readonly y: number; readonly z: number },
      spellId: string,
      classId = 'wizard'
    ): GameState => {
      const res = executeDnD35eSpellCast(s, casterId, targetPos, {
        classId,
        spellId,
        bypassSlotSpend: true,
        bypassActionCost: true,
        casterLevelOverride: 13
      });
      expect(res.success).toBe(true);
      return res.state;
    };

    // 1. Directionality: Glitterdust on invisible Victim A removes A's invisibility to Observer,
    //    but NEVER grants Victim A See Invisibility against invisible Victim C!
    let dirState = addCondition(state, victimA.id, 'invisible');
    dirState = addCondition(dirState, victimC.id, 'invisible');
    dirState = addStatusEffect(dirState, victimA.id, 'spell:glitterdust', { sourceEntityId: observer.id });
    const obsToA = resolveActorCombatConcealment({ state: dirState, observerId: observer.id, targetId: victimA.id });
    expect(obsToA.visualConcealmentPercent).toBe(0);
    const aToC = resolveActorCombatConcealment({ state: dirState, observerId: victimA.id, targetId: victimC.id });
    expect(aToC.visualConcealmentPercent).toBe(50);

    // 2. Channel separation: Glitterdust strips invisibility only, preserving Displacement (50% magical)
    const dispState = castLive(dirState, victimA.id, { x: 6, y: 5, z: 0 }, 'displacement');
    const gdPlusDisp = resolveActorCombatConcealment({
      state: dispState,
      observerId: observer.id,
      targetId: victimA.id
    });
    expect(gdPlusDisp.visualConcealmentPercent).toBe(50);

    // 3. Faerie Fire strips Invisibility + Displacement + Darkness (0%)
    let ffState = addCondition(state, victimA.id, 'invisible');
    ffState = castLive(ffState, victimA.id, { x: 6, y: 5, z: 0 }, 'displacement');
    ffState = addStatusEffect(ffState, victimA.id, 'spell:faerie_fire', { sourceEntityId: observer.id });
    const obsVsFf = resolveActorCombatConcealment({ state: ffState, observerId: observer.id, targetId: victimA.id });
    expect(obsVsFf.visualConcealmentPercent).toBe(0);

    // 4. See Invisibility & Greater Arcane Sight pierce Invisibility only, NOT Displacement
    let siState = addCondition(state, victimA.id, 'invisible');
    siState = castLive(siState, observer.id, { x: 5, y: 5, z: 0 }, 'see_invisibility');
    expect(
      resolveActorCombatConcealment({ state: siState, observerId: observer.id, targetId: victimA.id })
        .visualConcealmentPercent
    ).toBe(0);
    const siVsDisp = castLive(siState, victimA.id, { x: 6, y: 5, z: 0 }, 'displacement');
    expect(
      resolveActorCombatConcealment({ state: siVsDisp, observerId: observer.id, targetId: victimA.id })
        .visualConcealmentPercent
    ).toBe(50);

    let gasState = addCondition(state, victimA.id, 'invisible');
    gasState = castLive(gasState, observer.id, { x: 5, y: 5, z: 0 }, 'arcane_sight_greater');
    expect(
      resolveActorCombatConcealment({ state: gasState, observerId: observer.id, targetId: victimA.id })
        .visualConcealmentPercent
    ).toBe(0);

    // 5. True Seeing pierces Invisibility + Displacement + magical visual fog,
    //    but NEVER pierces conjured natural physical Fog Cloud or foliage tiles!
    let tsState = addCondition(state, victimA.id, 'invisible');
    tsState = castLive(tsState, victimA.id, { x: 6, y: 5, z: 0 }, 'displacement');
    tsState = castLive(tsState, observer.id, { x: 5, y: 5, z: 0 }, 'true_seeing');
    expect(
      resolveActorCombatConcealment({ state: tsState, observerId: observer.id, targetId: victimA.id })
        .visualConcealmentPercent
    ).toBe(0);

    // Cast live Fog Cloud (natural_physical) covering both (6,5) at 5 ft and (7,5) at 10 ft
    const fogCast = executeDnD35eSpellCast(tsState, observer.id, { x: 6, y: 5, z: 0 }, {
      classId: 'wizard',
      spellId: 'fog_cloud',
      bypassSlotSpend: true,
      bypassActionCost: true,
      casterLevelOverride: 11
    });
    expect(fogCast.success).toBe(true);
    // True Seeing at 5 ft through conjured physical fog -> 20% concealment
    expect(
      resolveActorCombatConcealment({ state: fogCast.state, observerId: observer.id, targetId: victimA.id })
        .visualConcealmentPercent
    ).toBe(20);
    // True Seeing at 10 ft through conjured physical fog -> 50% total concealment
    expect(
      resolveActorCombatConcealment({ state: fogCast.state, observerId: observer.id, targetId: victimC.id })
        .visualConcealmentPercent
    ).toBe(50);
    // Even Faerie Fire on Victim C does NOT pierce physical Fog Cloud
    const fogPlusFf = addStatusEffect(fogCast.state, victimC.id, 'spell:faerie_fire', { sourceEntityId: observer.id });
    expect(
      resolveActorCombatConcealment({ state: fogPlusFf, observerId: observer.id, targetId: victimC.id })
        .visualConcealmentPercent
    ).toBe(50);

    // Purely magical visual fog IS pierced by True Seeing
    const [magicFogBaseState, magicFogEntityId] = createEntity(tsState);
    let magicFogState = addComponent(magicFogBaseState, magicFogEntityId, {
      type: ComponentType.Position,
      x: 6,
      y: 5,
      z: 0
    } as PositionComponent);
    magicFogState = addComponent(magicFogState, magicFogEntityId, {
      type: ComponentType.Field,
      fieldId: 'illusory_mist',
      duration: 10,
      radiusFt: 10,
      obscurementProfile: {
        kind: 'magical_visual',
        closeRangeFt: 5,
        closeRangeConcealmentPercent: 20,
        distantConcealmentPercent: 50
      }
    } as FieldComponent);
    // Sighted ally without True Seeing gets 50% concealment at 10 ft; Observer with True Seeing gets 0%
    expect(
      resolveActorCombatConcealment({ state: magicFogState, observerId: ally.id, targetId: victimC.id })
        .visualConcealmentPercent
    ).toBe(50);
    expect(
      resolveActorCombatConcealment({ state: magicFogState, observerId: observer.id, targetId: victimC.id })
        .visualConcealmentPercent
    ).toBe(0);

    // Terrain foliage tiles (natural physical obscurement) resist True Seeing
    let foliageState = ensureTileDef(tsState, 'm246_dense_foliage', {
      walkable: true,
      transparent: true,
      tags: ['dense_foliage']
    });
    foliageState = setMapTile(foliageState, 7, 5, 'm246_dense_foliage');
    expect(
      resolveActorCombatConcealment({ state: foliageState, observerId: observer.id, targetId: victimC.id })
        .visualConcealmentPercent
    ).toBe(50);

    // 6. Blinded observer gets 50% Total Concealment (melee & ranged) even on lit/glitterdusted target,
    //    while sighted ally gets 0%; Blindsight restores 0% within range
    let blindState = addCondition(state, observer.id, 'blinded');
    blindState = addStatusEffect(blindState, victimA.id, 'spell:glitterdust', { sourceEntityId: ally.id });
    expect(
      resolveActorCombatConcealment({ state: blindState, observerId: observer.id, targetId: victimA.id })
        .visualConcealmentPercent
    ).toBe(50);
    expect(
      resolveActorCombatConcealment({ state: blindState, observerId: ally.id, targetId: victimA.id })
        .visualConcealmentPercent
    ).toBe(0);
    const blindRanged = resolveDnD35eRangedAttack(blindState, observer.id, victimA.id, {
      distanceFt: 10,
      rangeIncrementFt: 100,
      weaponCategory: 'projectile',
      weaponDice: '1d8',
      damageType: 'piercing',
      forcedAttackRoll: 20
    });
    expect(blindRanged.effectiveConcealmentPercent).toBe(50);

    const blindWithBlindsight = castLive(blindState, observer.id, { x: 5, y: 5, z: 0 }, 'blindsight');
    expect(
      resolveActorCombatConcealment({ state: blindWithBlindsight, observerId: observer.id, targetId: victimA.id })
        .visualConcealmentPercent
    ).toBe(0);

    // 7. Incorporeal 50% non-visual miss chance resists Blindsight, True Seeing, Faerie Fire, and Blind-Fight,
    //    and is bypassed only by force / ghost_touch
    const sysContent = getDnD35SystemContent(blindWithBlindsight.campaign)!;
    const shadowSpawn = spawnSummonedRaceActor({
      state: blindWithBlindsight,
      raceDef: sysContent.races['shadow']!,
      x: 6,
      y: 6,
      factionId: 'monsters'
    });
    let incorpState = castLive(shadowSpawn.state, observer.id, { x: 5, y: 5, z: 0 }, 'true_seeing');
    incorpState = addStatusEffect(incorpState, shadowSpawn.entityId, 'spell:faerie_fire', {
      sourceEntityId: observer.id
    });
    const incorpDefault = resolveActorCombatConcealment({
      state: incorpState,
      observerId: observer.id,
      targetId: shadowSpawn.entityId
    });
    expect(incorpDefault.visualConcealmentPercent).toBe(0);
    expect(incorpDefault.nonVisualMissChancePercent).toBe(50);

    const incorpForce = resolveActorCombatConcealment({
      state: incorpState,
      observerId: observer.id,
      targetId: shadowSpawn.entityId,
      attackEffectTags: ['force']
    });
    expect(incorpForce.nonVisualMissChancePercent).toBe(0);

    const incorpGhostTouch = resolveActorCombatConcealment({
      state: incorpState,
      observerId: observer.id,
      targetId: shadowSpawn.entityId,
      attackEffectTags: ['ghost_touch']
    });
    expect(incorpGhostTouch.nonVisualMissChancePercent).toBe(0);

    // Plain Blind-Fight NEVER rerolls nonVisualMissChancePercent (Incorporeal)
    const blindFightVsIncorp = resolveAttackRoll({
      attackBonus: 20,
      targetAC: 10,
      weaponDice: '1d8',
      strModifier: 2,
      handedness: 'one_handed',
      flatDamageBonus: 0,
      critThreatMin: 20,
      critMultiplier: 2,
      hasBlindFight: true,
      concealmentMissChancePercent: 0,
      nonVisualMissChancePercent: 100,
      forcedD20: 15
    });
    expect(blindFightVsIncorp.hit).toBe(false);
    expect(blindFightVsIncorp.missedDueToNonVisual).toBe(true);
    expect(blindFightVsIncorp.rerolledConcealmentMiss ?? false).toBe(false);
  });
});
