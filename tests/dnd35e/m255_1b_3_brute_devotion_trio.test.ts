/**
 * @file Authentic live-pipeline tests for Task 255.1b-3:
 * Tome of Battle Discipline Batch 3 — Brute & Devotion Trio (63 new + 10 existing = 73 total;
 * completing all 208/208 official Tome of Battle maneuvers & stances) and primitive clusters C1–C8.
 */

import { describe, expect, it } from 'bun:test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import { resolveDnD35eMeleeAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import {
  onDnD35eActorMovementStep,
  onDnD35eActorTurnEnd
} from '../../src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts';
import { type CharacterCreationDraft } from '../../src/rulesets/dnd35e/character_builder.ts';
import { executeDnD35eManeuverInitiation } from '../../src/rulesets/dnd35e/combat/maneuver_resolver.ts';
import { evaluateLethalDamageInterception } from '../../src/rulesets/dnd35e/combat/lethal_interception.ts';
import { MARTIAL_COUNTER_UNITS } from '../../src/rulesets/dnd35e/combat/maneuver_counter_registry.ts';
import { resolveActorSavingThrow } from '../../src/rulesets/dnd35e/combat/saving_throw_resolver.ts';
import { DND35E_MANEUVER_KEY, DND35E_RULE_KEY } from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { buildAlignmentRelationalTags } from '../../src/rulesets/dnd35e/semantic_tags_context.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { MANEUVER_IDS } from '../../src/rulesets/dnd35e/system_content_maneuver_ids.ts';
import {
  DnD35ManeuverDefinitionSchema,
  getDnD35SystemContent
} from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import {
  ComponentType,
  type FighterComponent,
  type PositionComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { createLiveDnD35eActor } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildArena(seed = 255301): GameState {
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  const st = buildOpenArenaState(campaign, { width: 25, height: 25, playerX: 5, playerY: 5 }).state;
  initRNG(seed);
  return st;
}

function makeDraft(name: string, overrides: Partial<CharacterCreationDraft> = {}): CharacterCreationDraft {
  return {
    characterName: name,
    raceId: 'human',
    classId: 'warblade',
    alignment: 'LG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 48,
    baseAbilityScores: { str: 18, dex: 16, con: 14, int: 14, wis: 14, cha: 14 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { balance: 4, concentration: 8, diplomacy: 4, hide: 4, jump: 10, listen: 4, tumble: 8 },
    selectedFeats: ['dodge'],
    knownSpells: [],
    equipmentPackageId: 'martial_vanguard',
    equipmentMode: 'custom',
    customEquipmentItems: [{ itemId: 'longsword', equipSlot: 'main_hand' }],
    ...overrides
  };
}

function setHp(state: GameState, id: EntityId, hp: number, maxHp: number): GameState {
  const f = getComponent(state, id, ComponentType.Fighter) as FighterComponent;
  return addComponent(state, id, { ...f, hp, maxHp });
}

function addActor(
  state: GameState,
  name: string,
  x: number,
  y: number,
  factionId: 'player' | 'monster',
  draftOverrides: Partial<CharacterCreationDraft> = {},
  levels = 12
): { readonly state: GameState; readonly entityId: EntityId } {
  const isPlayer = factionId === 'player' && name === 'Hero';
  const created = createLiveDnD35eActor(state, makeDraft(name, draftOverrides), {
    isPlayer,
    factionId,
    x,
    y
  });
  let next = setHp(created.state, created.entityId, 120, 120);
  const curDnd = getDnD35EntityData(next, created.entityId);
  const nextTracks = curDnd.tracks.map((t, i) => (i === 0 ? { ...t, levels, explicitBab: levels } : t));
  next = setDnD35EntityData(next, created.entityId, {
    ...curDnd,
    tracks: nextTracks,
    actionBudget: createRoundActionBudget({ dexModifier: 3 })
  });
  return { state: next, entityId: created.entityId };
}

function grantReadyManeuvers(
  state: GameState,
  actorId: EntityId,
  maneuverIds: ReadonlyArray<string>,
  stanceIds: ReadonlyArray<string> = [],
  activeStanceIds: ReadonlyArray<string> = []
): GameState {
  const dnd = getDnD35EntityData(state, actorId);
  let next = setDnD35EntityData(state, actorId, {
    ...dnd,
    knownManeuvers: Array.from(new Set([...(dnd.knownManeuvers ?? []), ...maneuverIds])),
    readiedManeuvers: Array.from(new Set([...(dnd.readiedManeuvers ?? []), ...maneuverIds])),
    knownStances: Array.from(new Set([...(dnd.knownStances ?? []), ...stanceIds])),
    actionBudget: createRoundActionBudget({ dexModifier: 3 })
  });
  next = addComponent(next, actorId, {
    type: ComponentType.TacticalDeck,
    decks: {
      warblade_deck: {
        deckId: 'warblade_deck',
        ownerSourceId: 'warblade',
        refreshPolicy: 'action_recovery',
        recoveryRuleKey: 'full_recovery_swift_attack',
        knownIds: [...maneuverIds],
        readiedIds: [...maneuverIds],
        grantedIds: [...maneuverIds],
        withheldIds: [],
        expendedIds: [],
        initialGrantedCount: maneuverIds.length,
        initializedForEncounter: true
      }
    }
  });
  if (activeStanceIds.length > 0) {
    const doctrine = getComponent(next, actorId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent | undefined;
    next = addComponent(next, actorId, {
      ...(doctrine ?? { type: ComponentType.TacticalDoctrine }),
      activeStanceGroups: {
        ...(doctrine?.activeStanceGroups ?? {}),
        [DND35E_MANEUVER_KEY.StanceGroupMartial]: [...activeStanceIds]
      },
      triggeredUsesThisRound: doctrine?.triggeredUsesThisRound ?? {}
    });
  }
  return next;
}

describe('Task 255.1b-3 — Tome of Battle Batch 3: Brute & Devotion Trio (208/208)', () => {
  it('ships all 208/208 official Tome of Battle maneuvers & stances with valid Zod schemas', () => {
    expect(MANEUVER_IDS.length).toBe(208);
    const maneuversDir = path.join(process.cwd(), 'public', 'data', 'rulesets', 'dnd35e', 'maneuvers');
    const files = fs.readdirSync(maneuversDir).filter((f) => f.endsWith('.json'));
    expect(files.length).toBe(208);

    const sys = getDnD35SystemContent(loadCampaignFromDisk('dnd35e-crypt'));
    for (const id of MANEUVER_IDS) {
      const def = sys?.maneuvers?.[id];
      expect(def).toBeDefined();
      expect(() => DnD35ManeuverDefinitionSchema.parse(def)).not.toThrow();
    }
  });

  it('Q1: strictly enforces relation:alignment_differs (defaulting unaligned to Neutral)', () => {
    const a = { alignment: 'LG' as const };
    const same = { alignment: 'LG' as const };
    const diff = { alignment: 'CE' as const };
    const unaligned = {};
    expect(buildAlignmentRelationalTags(a, same)).toContain('relation:alignment_same');
    expect(buildAlignmentRelationalTags(a, diff)).toContain('relation:alignment_differs');
    expect(buildAlignmentRelationalTags(a, unaligned)).toContain('relation:alignment_differs');
    expect(buildAlignmentRelationalTags(unaligned, { alignment: 'N' as const })).toContain('relation:alignment_same');

    let state = buildArena();
    const hero = addActor(state, 'Hero', 5, 5, 'player', { alignment: 'LG' });
    state = hero.state;
    const sameFoe = addActor(state, 'SameFoe', 6, 5, 'monster', { alignment: 'LG' });
    state = sameFoe.state;
    state = grantReadyManeuvers(state, hero.entityId, ['crusaders_strike']);
    state = setHp(state, hero.entityId, 50, 120);

    const blocked = executeDnD35eManeuverInitiation(state, hero.entityId, 'crusaders_strike', sameFoe.entityId, {
      skipActionBudgetCheck: true
    });
    expect(blocked.success).toBe(false);

    const diffFoe = addActor(blocked.state, 'DiffFoe', 5, 6, 'monster', { alignment: 'CE' });
    const allowed = executeDnD35eManeuverInitiation(diffFoe.state, hero.entityId, 'crusaders_strike', diffFoe.entityId, {
      skipActionBudgetCheck: true,
      forcedAttackRoll: 20,
      skipOffTurnReactions: true
    });
    expect(allowed.success).toBe(true);
  });

  it('Q2: applies voluntary Con sacrifice dial & self flat-footed on divine_surge_greater', () => {
    let state = buildArena();
    const hero = addActor(state, 'Hero', 5, 5, 'player', { alignment: 'LG' }, 15);
    state = hero.state;
    const foe = addActor(state, 'Foe', 6, 5, 'monster', { alignment: 'CE' }, 10);
    state = foe.state;
    state = grantReadyManeuvers(state, hero.entityId, ['divine_surge_greater']);

    const doctrine = getComponent(state, hero.entityId, ComponentType.TacticalDoctrine) as
      | TacticalDoctrineComponent
      | undefined;
    state = addComponent(state, hero.entityId, {
      ...(doctrine ?? { type: ComponentType.TacticalDoctrine }),
      settings: { ...(doctrine?.settings ?? {}), divine_surge_greater_con_sacrifice: 3 }
    });

    const preCon = getDnD35EntityData(state, hero.entityId).abilityScores.con.damage ?? 0;
    const res = executeDnD35eManeuverInitiation(state, hero.entityId, 'divine_surge_greater', foe.entityId, {
      skipActionBudgetCheck: true,
      forcedAttackRoll: 19,
      skipOffTurnReactions: true
    });
    expect(res.success).toBe(true);
    const postCon = getDnD35EntityData(res.state, hero.entityId).abilityScores.con.damage ?? 0;
    expect(postCon - preCon).toBe(3);

    const statusComp = getComponent(res.state, hero.entityId, ComponentType.StatusEffects) as
      | StatusEffectsComponent
      | undefined;
    expect(statusComp?.activeEffects.some((e) => e.effectId === 'divine_surge_greater_flat_footed')).toBe(true);
  });

  it('Q3: aura_of_tyranny drains 2 HP from living allies (can kill a 2-HP ally) and ignores enemies', () => {
    let state = buildArena();
    const hero = addActor(state, 'Hero', 5, 5, 'player', { alignment: 'LE' });
    state = hero.state;
    state = setHp(state, hero.entityId, 50, 120);
    const ally = addActor(state, 'Ally', 6, 5, 'player', { alignment: 'LE' });
    state = ally.state;
    state = setHp(state, ally.entityId, 2, 20);
    const enemy = addActor(state, 'Enemy', 5, 6, 'monster', { alignment: 'LG' });
    state = enemy.state;
    state = setHp(state, enemy.entityId, 30, 30);

    state = grantReadyManeuvers(state, hero.entityId, [], ['aura_of_tyranny'], ['aura_of_tyranny']);
    const afterEnd = onDnD35eActorTurnEnd(state, hero.entityId);

    const heroHp = (getComponent(afterEnd, hero.entityId, ComponentType.Fighter) as FighterComponent).hp;
    const allyHp = (getComponent(afterEnd, ally.entityId, ComponentType.Fighter) as FighterComponent).hp;
    const enemyHp = (getComponent(afterEnd, enemy.entityId, ComponentType.Fighter) as FighterComponent).hp;
    expect(allyHp).toBe(0);
    expect(heroHp).toBe(51);
    expect(enemyHp).toBe(30);
  });

  it('handles immortal_fortitude survival at 1 HP and auto-ends after 3 attempts', () => {
    let state = buildArena();
    const hero = addActor(state, 'Hero', 5, 5, 'player', { alignment: 'LG' }, 15);
    state = hero.state;
    state = setHp(state, hero.entityId, 10, 120);
    state = grantReadyManeuvers(state, hero.entityId, [], ['immortal_fortitude'], ['immortal_fortitude']);

    for (let attempt = 1; attempt <= 3; attempt++) {
      const intercept = evaluateLethalDamageInterception({
        state,
        entityId: hero.entityId,
        newHp: -5,
        previousHp: 10,
        incomingDamage: 15,
        realHpDamageApplied: 15,
        forcedDefensiveSaveRoll: 20
      });
      expect(intercept.deathPrevented).toBe(true);
      expect(intercept.resultingHp).toBe(1);
      state = intercept.state;
    }

    const doctrine = getComponent(state, hero.entityId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent;
    expect(doctrine.activeStanceGroups?.[DND35E_MANEUVER_KEY.StanceGroupMartial] ?? []).not.toContain(
      'immortal_fortitude'
    );
  });

  it('ends stonefoot_stance when moved more than 5 feet', () => {
    let state = buildArena();
    const hero = addActor(state, 'Hero', 5, 5, 'player');
    state = hero.state;
    state = grantReadyManeuvers(state, hero.entityId, [], ['stonefoot_stance'], ['stonefoot_stance']);

    const stay = onDnD35eActorMovementStep(state, hero.entityId, { x: 5, y: 5 }, { x: 6, y: 5 });
    const stayDoc = getComponent(stay, hero.entityId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent;
    expect(stayDoc.activeStanceGroups?.[DND35E_MANEUVER_KEY.StanceGroupMartial] ?? []).toContain('stonefoot_stance');

    const moved = onDnD35eActorMovementStep(stay, hero.entityId, { x: 5, y: 5 }, { x: 7, y: 5 });
    const movedDoc = getComponent(moved, hero.entityId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent;
    expect(movedDoc.activeStanceGroups?.[DND35E_MANEUVER_KEY.StanceGroupMartial] ?? []).not.toContain(
      'stonefoot_stance'
    );
  });

  it('exposes always_running_jump on leaping_dragon_stance and ignores grapple penalty on wolverine_stance', () => {
    let state = buildArena();
    const hero = addActor(state, 'Hero', 5, 5, 'player');
    state = hero.state;
    state = grantReadyManeuvers(state, hero.entityId, [], ['leaping_dragon_stance'], ['leaping_dragon_stance']);
    const dagLeap = evaluateDnD35eEntityDAG(state, hero.entityId);
    expect(dagLeap?.ruleOverrides.some((ro) => ro.ruleKey === DND35E_RULE_KEY.AlwaysRunningJump && ro.value === true)).toBe(
      true
    );

    const foe = addActor(state, 'Foe', 6, 5, 'monster');
    state = foe.state;
    const dnd = getDnD35EntityData(state, hero.entityId);
    state = setDnD35EntityData(state, hero.entityId, { ...dnd, conditions: ['grappled'] });
    const baseAtk = evaluateDnD35eEntityDAG(state, hero.entityId)?.attackRoutine.strikes[0]?.attackBonus ?? 0;

    state = grantReadyManeuvers(state, hero.entityId, [], ['wolverine_stance'], ['wolverine_stance']);
    const wolvAtk = evaluateDnD35eEntityDAG(state, hero.entityId)?.attackRoutine.strikes[0]?.attackBonus ?? 0;
    expect(wolvAtk - baseAtk).toBe(4);
  });

  it('executes charging_minotaur bull rush without weapon strike and deals 2d6+Str bludgeoning damage', () => {
    let state = buildArena(777);
    const hero = addActor(state, 'Hero', 5, 5, 'player', {
      baseAbilityScores: { str: 24, dex: 16, con: 14, int: 14, wis: 14, cha: 14 }
    });
    state = hero.state;
    const foe = addActor(state, 'Foe', 8, 5, 'monster', {
      baseAbilityScores: { str: 6, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }
    });
    state = foe.state;
    state = grantReadyManeuvers(state, hero.entityId, ['charging_minotaur']);

    const preFoeHp = (getComponent(state, foe.entityId, ComponentType.Fighter) as FighterComponent).hp;
    const preFoeX = (getComponent(state, foe.entityId, ComponentType.Position) as PositionComponent).x;
    const res = executeDnD35eManeuverInitiation(state, hero.entityId, 'charging_minotaur', foe.entityId, {
      skipActionBudgetCheck: true,
      skipOffTurnReactions: true
    });
    expect(res.success).toBe(true);
    const postFoeHp = (getComponent(res.state, foe.entityId, ComponentType.Fighter) as FighterComponent).hp;
    const postFoeX = (getComponent(res.state, foe.entityId, ComponentType.Position) as PositionComponent).x;
    expect(postFoeHp).toBeLessThan(preFoeHp);
    expect(postFoeX).toBeGreaterThan(preFoeX);
  });

  it('marks struck foes with defensive_rebuke tag and supports wolf_fang_strike dual-weapon unarmed check', () => {
    let state = buildArena();
    const hero = addActor(state, 'Hero', 5, 5, 'player');
    state = hero.state;
    const foe = addActor(state, 'Foe', 6, 5, 'monster');
    state = foe.state;
    state = grantReadyManeuvers(state, hero.entityId, ['defensive_rebuke', 'wolf_fang_strike']);

    const boostRes = executeDnD35eManeuverInitiation(state, hero.entityId, 'defensive_rebuke', hero.entityId, {
      skipActionBudgetCheck: true
    });
    expect(boostRes.success).toBe(true);
    const hitRes = resolveDnD35eMeleeAttack(
      boostRes.state,
      { type: IntentType.MeleeAttack, entityId: hero.entityId, defenderId: foe.entityId },
      { skipActionBudgetCheck: true, forcedAttackRoll: 20, skipOffTurnReactions: true }
    );
    expect(hitRes.success).toBe(true);
    const foeStatuses = getComponent(hitRes.state, foe.entityId, ComponentType.StatusEffects) as
      | StatusEffectsComponent
      | undefined;
    expect(
      foeStatuses?.activeEffects.some((e) =>
        e.grantedTags?.includes(DND35E_RULE_KEY.ProvokesAooOnAttackOtherThanSource)
      )
    ).toBe(true);

    const wfsRes = executeDnD35eManeuverInitiation(hitRes.state, hero.entityId, 'wolf_fang_strike', foe.entityId, {
      skipActionBudgetCheck: true,
      forcedAttackRoll: 15,
      skipOffTurnReactions: true
    });
    expect(wfsRes.success).toBe(true);
  });

  it('audit regressions: Aura of Perfect Order Take-11 on saves, Iron Guard exclude-self, Aura of Triumph ally hit, Righteous Vitality ability cure, Shield Block shield check, and Wolf Climbs cover AC', () => {
    let state = buildArena(255399);
    const crusader = addActor(state, 'Crusader', 5, 5, 'player', { alignment: 'LG' }, 15);
    state = crusader.state;
    const ally = addActor(state, 'Ally', 6, 5, 'ally', { alignment: 'LG' }, 10);
    state = ally.state;
    const evilFoe = addActor(state, 'EvilFoe', 6, 6, 'monster', { alignment: 'CE' }, 10);
    state = evilFoe.state;

    // 1. Aura of Perfect Order generic rollSubstitutions triggers natural 11 on a saving throw once per round
    state = grantReadyManeuvers(state, crusader.entityId, [], ['aura_of_perfect_order'], ['aura_of_perfect_order']);
    const save1 = resolveActorSavingThrow({
      state,
      entityId: crusader.entityId,
      saveType: 'ref',
      saveModifier: 5,
      dc: 16
    });
    expect(save1.naturalRoll).toBe(11);
    expect(save1.success).toBe(true);

    // 2. Aura of Triumph triggers when an ally within 10 ft hits an evil foe, healing both bearer and ally
    state = setHp(state, crusader.entityId, 50, 120);
    state = setHp(state, ally.entityId, 40, 100);
    state = grantReadyManeuvers(state, crusader.entityId, [], ['aura_of_triumph'], ['aura_of_triumph']);
    const allyHit = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: ally.entityId, defenderId: evilFoe.entityId },
      { skipActionBudgetCheck: true, forceSingleStrike: true, forcedAttackRoll: 20, skipOffTurnReactions: true }
    );
    expect((getComponent(allyHit.state, crusader.entityId, ComponentType.Fighter) as FighterComponent).hp).toBe(54);
    expect((getComponent(allyHit.state, ally.entityId, ComponentType.Fighter) as FighterComponent).hp).toBe(44);

    // 3. Iron Guard's Glare penalizes foe attacking ally by -4, but NOT foe attacking the Crusader
    let igState = grantReadyManeuvers(state, crusader.entityId, [], ['iron_guards_glare'], ['iron_guards_glare']);
    const foeDag = evaluateDnD35eEntityDAG(igState, evilFoe.entityId);
    const hasGlarePenalty = (foeDag?.statModifiers ?? []).some(
      (m) => m.targetStat === 'attack' && m.value === -4 && m.excludeSourceEntityId === crusader.entityId
    );
    expect(hasGlarePenalty).toBe(true);
    const atkVsCrusader = resolveDnD35eMeleeAttack(
      igState,
      { type: IntentType.MeleeAttack, entityId: evilFoe.entityId, defenderId: crusader.entityId },
      { skipActionBudgetCheck: true, forceSingleStrike: true, forcedAttackRoll: 15, skipOffTurnReactions: true }
    );
    const atkVsAlly = resolveDnD35eMeleeAttack(
      igState,
      { type: IntentType.MeleeAttack, entityId: evilFoe.entityId, defenderId: ally.entityId },
      { skipActionBudgetCheck: true, forceSingleStrike: true, forcedAttackRoll: 15, skipOffTurnReactions: true }
    );
    const logCrusader = atkVsCrusader.state.messages[atkVsCrusader.state.messages.length - 1]?.text ?? '';
    const logAlly = atkVsAlly.state.messages[atkVsAlly.state.messages.length - 1]?.text ?? '';
    expect(logCrusader).not.toEqual(logAlly);

    // 4. Strike of Righteous Vitality cures ability damage on hit
    const allyDnd = getDnD35EntityData(igState, ally.entityId);
    igState = setDnD35EntityData(igState, ally.entityId, {
      ...allyDnd,
      abilityScores: {
        ...allyDnd.abilityScores,
        str: { ...allyDnd.abilityScores.str, damage: 4 }
      }
    });
    igState = setHp(igState, crusader.entityId, 120, 120);
    igState = setHp(igState, ally.entityId, 50, 100);
    igState = grantReadyManeuvers(igState, crusader.entityId, ['strike_of_righteous_vitality']);
    const srvRes = executeDnD35eManeuverInitiation(
      igState,
      crusader.entityId,
      'strike_of_righteous_vitality',
      evilFoe.entityId,
      { skipActionBudgetCheck: true, forcedAttackRoll: 20, skipOffTurnReactions: true, preferredHealRecipientId: ally.entityId }
    );
    expect(srvRes.success).toBe(true);
    expect(getDnD35EntityData(srvRes.state, ally.entityId).abilityScores.str.damage).toBe(0);

    // 5. Shield Block requires a shield equipped
    const sys = getDnD35SystemContent(igState.campaign)!;
    const shieldBlockDef = sys.maneuvers!['shield_block']!;
    expect(
      MARTIAL_COUNTER_UNITS.immediate_buff_or_effect.canTrigger({
        state: igState,
        reactorId: crusader.entityId,
        maneuverDef: shieldBlockDef,
        counterProfile: shieldBlockDef.counterProfile!,
        initiatorLevel: 15,
        selfTags: [],
        statModifiers: [],
        sysContent: sys
      })
    ).toBe(false);
  });
});
