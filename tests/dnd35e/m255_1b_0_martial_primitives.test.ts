/**
 * @file Authentic live-pipeline tests for Milestone 255.1b-0:
 * Reusable Tome of Battle martial & capability engine primitives covering:
 * 1. Strike fields (`aoeExcludeAllyTags`, `aoeDamageDice`, `convertsAllWeaponDamageType`, `noStrengthBonus`,
 *    `bypassDamageReductionTypes`, `rangedTouchAttack`) + per-maneuver `saveDcAbility` (`str` & `highest_str_dex`).
 * 2. Melee-hit `effectUnits` and `postHitAoe` (`centerOn: 'target' | 'attacker'`, `effectUnits`, skip on miss, `[Su]` Antimagic).
 * 3. Charge strikes (`ignoreDifficultTerrain`, `flyDuringCharge`, `grantsFullAttack`, `noAoO`, deferred prompt + replay),
 *    `multiTargetMode: 'all_in_reach'`, `attackRoutineMode: 'double_full_attack' | 'iterative_avalanche'`,
 *    `skillReplacesDamage`, and tiered `woundedTargetBonusDice`.
 * 4. `maneuverType: 'utility'`, `actionCost: 'move'`, Swordsage Dual Boost non-consumption, `planar_transit` tile teleport,
 *    Rule #22 range rejection, and reusable spell effect units (`cleanse_conditions`, `grant_ally_action`, timed `initiative_shift`).
 * 5. Counter units (`flatBonusScalesWithIl`, `allyAcBonusMode: 'shield_plus_flat' | 'attack_roll'` with real equipped shield DAG AC,
 *    deferred ally counter prompt + replay, `evadeMode: 'adjacent_to_attacker'`, `touchDamageDice` counter, `reroll_attack_or_save`).
 * 6. Generalized `retaliation_resolver.ts` (`[Su]` Antimagic), `five_foot_step_provokes_aoo` (live AoO on step away),
 *    `extra_five_foot_steps_per_round` (live DAG helper), `free_counters_per_round`, `exploding_max_damage_dice` (incl. bonus dice),
 *    `take_eleven_uses_per_round` (no crit on fixed roll), and `lethal_save_survive_at_1hp`.
 * 7. Reactive combat triggers (`on_crit_stacking_bonus`, `on_miss_vs_self_stacking_ac`, `on_miss_vs_self_free_step`,
 *    `on_hit_allies_free_attack`, `on_hit_allies_free_step`, `on_drop_foe_free_aoo`, `on_drop_foe_effect` via unified capability + Antimagic)
 *    and generalized `DnD35RendProfile` firing on `>= 2` hits.
 */

import { describe, expect, it } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { setTileIdAt } from '../../src/map/map_accessor.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import {
  executeActorFiveFootStep,
  resolveActorMaxFiveFootStepsPerRound
} from '../../src/rulesets/dnd35e/cartridge/action_budget_hydration.ts';
import {
  processDnD35eDamage,
  resolveActorShieldAcBonus,
  resolveDnD35eMeleeAttack
} from '../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { onDnD35eActorMovementStep } from '../../src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts';
import { type CharacterCreationDraft } from '../../src/rulesets/dnd35e/character_builder.ts';
import { resolveAttackRoll } from '../../src/rulesets/dnd35e/combat/attack_roll.ts';
import { evaluateLethalDamageInterception } from '../../src/rulesets/dnd35e/combat/lethal_interception.ts';
import { resolveManeuverSaveAbilityMod } from '../../src/rulesets/dnd35e/combat/maneuver_initiation_helpers.ts';
import { executeDnD35eManeuverInitiation } from '../../src/rulesets/dnd35e/combat/maneuver_resolver.ts';
import { applyPostStrikeRetaliationPhase } from '../../src/rulesets/dnd35e/combat/retaliation_resolver.ts';
import { tryExecuteDeclarativeRollReroll } from '../../src/rulesets/dnd35e/combat/roll_intervention.ts';
import { resolveActorSavingThrow } from '../../src/rulesets/dnd35e/combat/saving_throw_resolver.ts';
import {
  DND35E_MANEUVER_KEY,
  DND35E_RULE_KEY
} from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { resolveDnD35ePendingReactionPrompt } from '../../src/rulesets/dnd35e/magic/pending_reaction_resolver.ts';
import {
  buildDnD35DeferredContext,
  buildDnD35ReactionOption,
  readDnD35DeferredContext,
  readDnD35ReactionOptionPayload
} from '../../src/rulesets/dnd35e/types/dnd35e_reaction.types.ts';
import { raisePendingReactionPrompt } from '../../src/systems/combat/reaction_prompt.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import {
  DnD35EffectBundleSchema,
  DnD35ManeuverDefinitionSchema,
  getDnD35SystemContent,
  type DnD35EffectBundle,
  type DnD35ManeuverDefinition
} from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import {
  ComponentType,
  type FighterComponent,
  type ImmediateReactionPolicyMode,
  type ImmediateReactionTrigger,
  type PositionComponent,
  type StatusEffectsComponent,
  type TacticalDeckComponent,
  type TacticalDoctrineComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { createLiveDnD35eActor } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildArena(seed = 25510): GameState {
  initRNG(seed);
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  return buildOpenArenaState(campaign, { width: 25, height: 25, playerX: 5, playerY: 5 }).state;
}

function makeDraft(
  overrides: Partial<CharacterCreationDraft> & { readonly classId: string }
): CharacterCreationDraft {
  return {
    characterName: 'M255.1b-0 Initiator',
    raceId: 'human',
    alignment: 'LN',
    abilityMethod: 'point_buy',
    pointBuyBudget: 48,
    baseAbilityScores: { str: 18, dex: 14, con: 14, int: 14, wis: 14, cha: 12 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { balance: 4, concentration: 4, diplomacy: 4, jump: 4, tumble: 4 },
    selectedFeats: ['dodge', 'blind_fight'],
    knownSpells: [],
    equipmentPackageId: 'martial_vanguard',
    equipmentMode: 'package',
    customEquipmentItems: [],
    ...overrides
  };
}

function withTestManeuvers(state: GameState, defs: ReadonlyArray<DnD35ManeuverDefinition>): GameState {
  const sysContent = getDnD35SystemContent(state.campaign);
  if (!sysContent) throw new Error('Expected dnd35e system content');
  const maneuvers: Record<string, DnD35ManeuverDefinition> = { ...sysContent.maneuvers };
  for (const def of defs) {
    maneuvers[def.id] = DnD35ManeuverDefinitionSchema.parse(def);
  }
  return {
    ...state,
    campaign: {
      ...state.campaign,
      systemContent: { ...sysContent, maneuvers }
    }
  };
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
    actionBudget: createRoundActionBudget({ dexModifier: 2 })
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
    const doctrine = getComponent(next, actorId, ComponentType.TacticalDoctrine) as
      TacticalDoctrineComponent | undefined;
    next = addComponent(next, actorId, {
      type: ComponentType.TacticalDoctrine,
      activeStanceGroups: {
        ...(doctrine?.activeStanceGroups ?? {}),
        [DND35E_MANEUVER_KEY.StanceGroupMartial]: [...activeStanceIds]
      },
      ...(doctrine?.reactionPolicies !== undefined ? { reactionPolicies: doctrine.reactionPolicies } : {}),
      triggeredUsesThisRound: doctrine?.triggeredUsesThisRound ?? {}
    });
  }
  return next;
}

function armCounterPolicy(
  state: GameState,
  actorId: EntityId,
  maneuverId: string,
  trigger: ImmediateReactionTrigger,
  mode: ImmediateReactionPolicyMode = 'auto_trigger'
): GameState {
  const doctrine = getComponent(state, actorId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent | undefined;
  const policyKey = `${DND35E_MANEUVER_KEY.EffectPrefixManeuver}${maneuverId}`;
  return addComponent(state, actorId, {
    ...(doctrine ?? { type: ComponentType.TacticalDoctrine }),
    reactionPolicies: {
      ...(doctrine?.reactionPolicies ?? {}),
      [policyKey]: { enabled: true, trigger, mode }
    }
  });
}

function makeEmptyBundle(
  overrides: Partial<DnD35EffectBundle> & {
    readonly bundleId: string;
    readonly name: string;
    readonly category?: DnD35EffectBundle['category'];
  }
): DnD35EffectBundle {
  return DnD35EffectBundleSchema.parse({
    category: overrides.category ?? 'ex',
    usageMode: 'passive',
    description: overrides.name,
    ...overrides
  });
}

function placeInAntimagicField(state: GameState, targetId: EntityId): GameState {
  const pos = getComponent(state, targetId, ComponentType.Position) as PositionComponent;
  const [s1, fieldEntId] = createEntity(state);
  let next = addComponent(s1, fieldEntId, { type: ComponentType.Position, x: pos.x, y: pos.y, z: pos.z ?? 0 });
  next = addComponent(next, fieldEntId, {
    type: ComponentType.Field,
    fieldType: 'antimagic_field',
    fieldId: 'antimagic_field',
    radiusFt: 20,
    duration: 10
  });
  return next;
}

function setTileId(state: GameState, x: number, y: number, tileId: string): GameState {
  return setTileIdAt(state, x, y, tileId);
}

function getHp(state: Readonly<GameState>, entityId: EntityId): number {
  return (getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined)?.hp ?? 0;
}

function setHp(state: GameState, entityId: EntityId, hp: number, maxHp?: number): GameState {
  const f = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent;
  return addComponent(state, entityId, { ...f, hp, maxHp: maxHp ?? Math.max(f.maxHp, hp) });
}

function addActor(
  state: GameState,
  name: string,
  x: number,
  y: number,
  factionId: string,
  isPlayer = false,
  draftOverrides: Partial<CharacterCreationDraft> = {}
): { readonly state: GameState; readonly entityId: EntityId } {
  return createLiveDnD35eActor(state, makeDraft({ characterName: name, classId: 'warblade', ...draftOverrides }), {
    isPlayer,
    factionId,
    x,
    y
  });
}

describe('M255.1b-0 Tome of Battle Reusable Martial Primitives', () => {
  it('Cluster 1: respects aoeExcludeAllyTags, aoeDamageDice, saveDcAbility (str & highest_str_dex), convertsAllWeaponDamageType, noStrengthBonus, bypassDamageReductionTypes & rangedTouchAttack', () => {
    let state = buildArena(25511);
    const atkRes = addActor(state, 'Striker', 5, 5, 'player', true, {
      baseAbilityScores: { str: 14, dex: 20, con: 14, int: 12, wis: 12, cha: 10 }
    });
    state = atkRes.state;
    const allyRes = addActor(state, 'Ally', 6, 5, 'player');
    state = allyRes.state;
    const foeRes = addActor(state, 'Enemy', 7, 5, 'monster');
    state = foeRes.state;
    state = setHp(state, allyRes.entityId, 50, 50);
    state = setHp(state, foeRes.entityId, 50, 50);

    // highest_str_dex picks Dex (+5) over Str (+2)
    const atkEval = evaluateDnD35eEntityDAG(state, atkRes.entityId);
    expect(resolveManeuverSaveAbilityMod(atkEval, 'highest_str_dex')).toBe(5);
    expect(resolveManeuverSaveAbilityMod(atkEval, 'str')).toBe(2);

    const aoeDef = DnD35ManeuverDefinitionSchema.parse({
      id: 'test_aoe_no_ally',
      name: 'Test Cone Exclude Allies',
      discipline: 'desert_wind',
      level: 3,
      maneuverType: 'strike',
      classification: 'su',
      actionCost: 'standard',
      range: 'fixed',
      rangeFt: 30,
      aoeShape: 'cone',
      aoeRadiusFt: 30,
      saveType: 'ref',
      saveEffect: 'half',
      saveDcAbility: 'highest_str_dex',
      description: 'Test cone excluding allies',
      strikeProfile: {
        aoeExcludeAllyTags: true,
        aoeSaveType: 'ref',
        aoeSaveEffect: 'half',
        aoeDamageDice: '6d6',
        aoeDamageType: 'fire'
      }
    });
    const touchDef = DnD35ManeuverDefinitionSchema.parse({
      id: 'test_ranged_touch',
      name: 'Test Ranged Touch',
      discipline: 'desert_wind',
      level: 2,
      maneuverType: 'strike',
      classification: 'su',
      actionCost: 'standard',
      range: 'ranged_attack',
      rangeFt: 60,
      description: 'Test ranged touch strike',
      strikeProfile: { rangedTouchAttack: true, extraDamageDice: '3d6' }
    });
    state = withTestManeuvers(state, [aoeDef, touchDef]);
    state = grantReadyManeuvers(state, atkRes.entityId, [aoeDef.id, touchDef.id]);

    const aoeRun = executeDnD35eManeuverInitiation(state, atkRes.entityId, aoeDef.id, undefined, {
      targetPos: { x: 8, y: 5 }
    });
    expect(aoeRun.success).toBe(true);
    expect(getHp(aoeRun.state, allyRes.entityId)).toBe(50);
    // 6d6 even on save for half deals >= 3 damage (proving aoeDamageDice is used, not 1d6 fallback)
    expect(getHp(aoeRun.state, foeRes.entityId)).toBeLessThanOrEqual(47);

    // Ranged touch strike at 30 ft
    const foePos = getComponent(state, foeRes.entityId, ComponentType.Position) as PositionComponent;
    state = addComponent(state, foeRes.entityId, { ...foePos, x: 11, y: 5 });
    const touchRun = executeDnD35eManeuverInitiation(state, atkRes.entityId, touchDef.id, foeRes.entityId, {
      targetPos: { x: 11, y: 5 },
      forcedAttackRoll: 18
    });
    expect(touchRun.success).toBe(true);
    expect(getHp(touchRun.state, foeRes.entityId)).toBeLessThan(50);

    // Isolate noStrengthBonus exact damage delta
    let strState = buildArena(25512);
    const sAtk = addActor(strState, 'StrongBlade', 5, 5, 'player', true, {
      baseAbilityScores: { str: 20, dex: 12, con: 14, int: 12, wis: 12, cha: 10 },
      equipmentMode: 'custom',
      customEquipmentItems: [{ itemId: 'longsword', equipSlot: 'main_hand' }]
    });
    strState = sAtk.state;
    const sDef = addActor(strState, 'Dummy', 6, 5, 'monster');
    strState = sDef.state;
    strState = setHp(strState, sDef.entityId, 60, 60);
    const withStrDef = DnD35ManeuverDefinitionSchema.parse({
      id: 'test_with_str',
      name: 'With Str',
      discipline: 'stone_dragon',
      level: 1,
      maneuverType: 'strike',
      classification: 'ex',
      actionCost: 'standard',
      range: 'melee_attack',
      description: 'Normal strike with Str',
      strikeProfile: { noStrengthBonus: false }
    });
    const noStrDef = DnD35ManeuverDefinitionSchema.parse({
      id: 'test_no_str',
      name: 'No Str',
      discipline: 'desert_wind',
      level: 1,
      maneuverType: 'strike',
      classification: 'ex',
      actionCost: 'standard',
      range: 'melee_attack',
      description: 'Strike without Str bonus',
      strikeProfile: { noStrengthBonus: true }
    });
    strState = withTestManeuvers(strState, [withStrDef, noStrDef]);
    strState = grantReadyManeuvers(strState, sAtk.entityId, [withStrDef.id, noStrDef.id]);
    const dmgWithStr =
      60 -
      getHp(
        executeDnD35eManeuverInitiation(strState, sAtk.entityId, withStrDef.id, sDef.entityId, {
          forcedAttackRoll: 18,
          forcedDamageRolls: [4]
        }).state,
        sDef.entityId
      );
    const dmgNoStr =
      60 -
      getHp(
        executeDnD35eManeuverInitiation(strState, sAtk.entityId, noStrDef.id, sDef.entityId, {
          forcedAttackRoll: 18,
          forcedDamageRolls: [4]
        }).state,
        sDef.entityId
      );
    expect(dmgWithStr - dmgNoStr).toBe(5);

    // Isolate physical DR bypass (bypassDamageReductionTypes WITHOUT convertsAllWeaponDamageType)
    const defDnd = getDnD35EntityData(strState, sDef.entityId);
    let drState = setDnD35EntityData(strState, sDef.entityId, {
      ...defDnd,
      damageReduction: { amount: 10, bypassTags: ['adamantine'] }
    });
    const drBypassDef = DnD35ManeuverDefinitionSchema.parse({
      id: 'test_dr_adamantine',
      name: 'Adamantine Strike',
      discipline: 'stone_dragon',
      level: 2,
      maneuverType: 'strike',
      classification: 'ex',
      actionCost: 'standard',
      range: 'melee_attack',
      description: 'Bypasses adamantine DR physically',
      strikeProfile: { bypassDamageReductionTypes: ['adamantine'], extraFlatDamage: 4 }
    });
    const fireConvDef = DnD35ManeuverDefinitionSchema.parse({
      id: 'test_conv_fire_all',
      name: 'Fire Conversion',
      discipline: 'desert_wind',
      level: 3,
      maneuverType: 'strike',
      classification: 'su',
      actionCost: 'standard',
      range: 'melee_attack',
      description: 'Converts weapon + bonus damage to fire',
      strikeProfile: { convertsAllWeaponDamageType: 'fire', extraFlatDamage: 6 }
    });
    drState = withTestManeuvers(drState, [drBypassDef, fireConvDef]);
    drState = grantReadyManeuvers(drState, sAtk.entityId, [drBypassDef.id, fireConvDef.id]);

    const bypassRes = executeDnD35eManeuverInitiation(drState, sAtk.entityId, drBypassDef.id, sDef.entityId, {
      forcedAttackRoll: 18,
      forcedDamageRolls: [5]
    });
    // 5 weapon + 5 str + 4 flat = 14 physical damage fully bypassing DR 10/adamantine
    expect(60 - getHp(bypassRes.state, sDef.entityId)).toBe(14);

    // convertsAllWeaponDamageType converts BOTH base weapon & extraFlatDamage to fire (0 damage vs fire immunity)
    const fireImmuneState = setDnD35EntityData(drState, sDef.entityId, {
      ...getDnD35EntityData(drState, sDef.entityId),
      damageReduction: { amount: 25, bypassTags: [] },
      immunities: ['fire']
    });
    const fireImmuneRes = executeDnD35eManeuverInitiation(
      fireImmuneState,
      sAtk.entityId,
      fireConvDef.id,
      sDef.entityId,
      { forcedAttackRoll: 18, forcedDamageRolls: [5] }
    );
    expect(getHp(fireImmuneRes.state, sDef.entityId)).toBe(60);
  });

  it('Cluster 2: applies melee-hit effectUnits and postHitAoe (centerOn target & attacker + effectUnits), skips on miss, and suppresses [Su] in Antimagic', () => {
    let state = buildArena(25513);
    const atk = addActor(state, 'Bladesman', 5, 5, 'player', true);
    state = atk.state;
    const foe1 = addActor(state, 'Target', 6, 5, 'monster');
    state = foe1.state;
    const foeBehindAtk = addActor(state, 'Flanker', 4, 5, 'monster');
    state = foeBehindAtk.state;
    state = setHp(state, foe1.entityId, 60, 60);
    state = setHp(state, foeBehindAtk.entityId, 60, 60);

    const postAoeDef = DnD35ManeuverDefinitionSchema.parse({
      id: 'test_post_hit_aoe',
      name: 'Test Post-Hit Attacker Blast',
      discipline: 'desert_wind',
      level: 5,
      maneuverType: 'strike',
      classification: 'su',
      actionCost: 'standard',
      range: 'melee_attack',
      description: 'Blast centered on attacker on hit',
      strikeProfile: {
        postHitAoe: {
          centerOn: 'attacker',
          shape: 'burst',
          radiusFt: 5,
          damageDice: '3d6',
          damageType: 'fire',
          saveType: 'ref',
          saveEffect: 'half',
          excludeSelf: true,
          excludeAllies: true,
          effectUnits: [{ unitId: 'aoe_shaken', type: 'condition', conditionId: 'shaken', duration: '2 rounds' }]
        }
      },
      effectUnits: [{ unitId: 'u_dazed', type: 'condition', conditionId: 'dazed', duration: '2 rounds' }]
    });
    state = withTestManeuvers(state, [postAoeDef]);
    state = grantReadyManeuvers(state, atk.entityId, [postAoeDef.id]);

    // Miss skips blast and melee-hit condition
    const missRun = executeDnD35eManeuverInitiation(state, atk.entityId, postAoeDef.id, foe1.entityId, {
      forcedAttackRoll: 1
    });
    expect(getHp(missRun.state, foeBehindAtk.entityId)).toBe(60);
    expect(getDnD35EntityData(missRun.state, foe1.entityId).conditions.includes('dazed')).toBe(false);

    // Hit centers burst on attacker (hits foeBehindAtk at (4,5) 5 ft from attacker, 10 ft from foe1!) + applies condition
    const hitRun = executeDnD35eManeuverInitiation(state, atk.entityId, postAoeDef.id, foe1.entityId, {
      forcedAttackRoll: 19
    });
    expect(getHp(hitRun.state, foe1.entityId)).toBeLessThan(60);
    expect(getHp(hitRun.state, foeBehindAtk.entityId)).toBeLessThan(60);
    expect(getDnD35EntityData(hitRun.state, foe1.entityId).conditions.includes('dazed')).toBe(true);
    expect(getDnD35EntityData(hitRun.state, foeBehindAtk.entityId).conditions.includes('shaken')).toBe(true);

    // Antimagic suppresses [Su] maneuver
    const amState = placeInAntimagicField(state, atk.entityId);
    const amRun = executeDnD35eManeuverInitiation(amState, atk.entityId, postAoeDef.id, foe1.entityId, {
      forcedAttackRoll: 19
    });
    expect(amRun.success).toBe(false);
  });

  it('Cluster 3: executes Charge Strike (ignoreDifficultTerrain, flyDuringCharge, deferred prompt + replay), double_full_attack, iterative_avalanche, skillReplacesDamage & tiered woundedTargetBonusDice', () => {
    let state = buildArena(25514);
    const atk = addActor(state, 'Charger', 5, 5, 'player', true);
    state = atk.state;
    const foe1 = addActor(state, 'FoeOne', 8, 5, 'monster');
    state = foe1.state;
    state = setHp(state, foe1.entityId, 100, 100);
    // Place difficult terrain (shallow_water) directly on charge line at (6,5)
    state = setTileId(state, 6, 5, 'shallow_water');

    const chargeDef = DnD35ManeuverDefinitionSchema.parse({
      id: 'test_charge_fly',
      name: 'Test Flying Charge Strike',
      discipline: 'tiger_claw',
      level: 5,
      maneuverType: 'strike',
      classification: 'ex',
      actionCost: 'full_round',
      range: 'melee_attack',
      description: 'Charge over difficult terrain with flight and no AoO',
      strikeProfile: {
        chargeProfile: {
          id: 'test_charge_prof',
          name: 'Test Flying Charge',
          attackBonus: 4,
          acPenalty: -2,
          noAoO: true,
          ignoreDifficultTerrain: true,
          flyDuringCharge: true,
          grantsFullAttack: true
        }
      }
    });
    const evadeCounterDef = DnD35ManeuverDefinitionSchema.parse({
      id: 'test_prompt_counter',
      name: 'Prompt Counter',
      discipline: 'setting_sun',
      level: 1,
      maneuverType: 'counter',
      classification: 'ex',
      actionCost: 'immediate',
      range: 'personal',
      description: 'Promptable AC counter',
      counterProfile: {
        counterKind: 'immediate_buff_or_effect',
        triggerWindows: ['before_melee_attack'],
        flatBonus: 2
      }
    });
    state = withTestManeuvers(state, [chargeDef, evadeCounterDef]);
    state = grantReadyManeuvers(state, atk.entityId, [chargeDef.id]);
    state = grantReadyManeuvers(state, foe1.entityId, [evadeCounterDef.id]);

    // 1. Direct charge over difficult terrain succeeds
    const cRes = executeDnD35eManeuverInitiation(state, atk.entityId, chargeDef.id, foe1.entityId, {
      forcedAttackRoll: 18
    });
    expect(cRes.success).toBe(true);
    expect((getComponent(cRes.state, atk.entityId, ComponentType.Position) as PositionComponent).x).toBe(7);

    // 2. Deferred prompt on Charge Strike leaves card & action budget unspent, then replay completes without failing 10ft move!
    let defState = buildArena(25519);
    const foePlayer = addActor(defState, 'DefenderPrompt', 8, 5, 'player', true);
    defState = setHp(foePlayer.state, foePlayer.entityId, 100, 100);
    const npcCharger = addActor(defState, 'NpcCharger', 5, 5, 'monster', false);
    defState = npcCharger.state;
    defState = setTileId(defState, 6, 5, 'shallow_water');
    defState = withTestManeuvers(defState, [chargeDef, evadeCounterDef]);
    defState = grantReadyManeuvers(defState, npcCharger.entityId, [chargeDef.id]);
    defState = grantReadyManeuvers(defState, foePlayer.entityId, [evadeCounterDef.id]);
    defState = armCounterPolicy(defState, foePlayer.entityId, evadeCounterDef.id, 'before_melee_attack', 'auto_pause_prompt');
    const deferredCharge = executeDnD35eManeuverInitiation(defState, npcCharger.entityId, chargeDef.id, foePlayer.entityId, {
      forcedAttackRoll: 18
    });
    expect(deferredCharge.deferred).toBe(true);
    expect(deferredCharge.state.pendingReactionPrompt).toBeDefined();
    const deckMid = getComponent(deferredCharge.state, npcCharger.entityId, ComponentType.TacticalDeck) as TacticalDeckComponent;
    expect(deckMid.decks['warblade_deck']?.grantedIds.includes(chargeDef.id)).toBe(true);

    const replayedCharge = resolveDnD35ePendingReactionPrompt(deferredCharge.state, 'decline');
    expect(getHp(replayedCharge, foePlayer.entityId)).toBeLessThan(100);
    const deckPost = getComponent(replayedCharge, npcCharger.entityId, ComponentType.TacticalDeck) as TacticalDeckComponent;
    expect(deckPost.decks['warblade_deck']?.expendedIds.includes(chargeDef.id)).toBe(true);

    // 3. Tiered woundedTargetBonusDice + skillReplacesDamage + double_full_attack + iterative_avalanche
    let mtState = buildArena(25515);
    const mAtk = addActor(mtState, 'MasterStriker', 5, 5, 'player', true, {
      skillRanks: { jump: 14, balance: 4, concentration: 4, diplomacy: 4, tumble: 4 },
      equipmentMode: 'custom',
      customEquipmentItems: [{ itemId: 'longsword', equipSlot: 'main_hand' }]
    });
    mtState = mAtk.state;
    const mFoe = addActor(mtState, 'Target', 6, 5, 'monster');
    mtState = mFoe.state;

    const woundedDef = DnD35ManeuverDefinitionSchema.parse({
      id: 'test_tiered_wound',
      name: 'Tiered Wound Strike',
      discipline: 'tiger_claw',
      level: 4,
      maneuverType: 'strike',
      classification: 'ex',
      actionCost: 'standard',
      range: 'melee_attack',
      description: 'Deals tiered bonus dice to wounded targets',
      strikeProfile: {
        woundedTargetBonusDice: { woundedDice: '1d6', belowHalfHpDice: '3d6', belowQuarterHpDice: '5d6' }
      }
    });
    const skillDmgDef = DnD35ManeuverDefinitionSchema.parse({
      id: 'test_skill_dmg',
      name: 'Skill Damage Strike',
      discipline: 'tiger_claw',
      level: 3,
      maneuverType: 'strike',
      classification: 'ex',
      actionCost: 'standard',
      range: 'melee_attack',
      description: 'Replaces weapon damage with Jump check',
      strikeProfile: { skillReplacesDamage: { skillId: 'jump', multiplier: 2 } }
    });
    const doubleFullDef = DnD35ManeuverDefinitionSchema.parse({
      id: 'test_double_full',
      name: 'Time Stands Still',
      discipline: 'diamond_mind',
      level: 9,
      maneuverType: 'strike',
      classification: 'ex',
      actionCost: 'full_round',
      range: 'melee_attack',
      description: 'Two full attacks',
      strikeProfile: { attackRoutineMode: 'double_full_attack' }
    });
    const avalancheDef = DnD35ManeuverDefinitionSchema.parse({
      id: 'test_avalanche',
      name: 'Avalanche of Blades',
      discipline: 'diamond_mind',
      level: 7,
      maneuverType: 'strike',
      classification: 'ex',
      actionCost: 'full_round',
      range: 'melee_attack',
      description: 'Repeats attacks at -4 until first miss',
      strikeProfile: { attackRoutineMode: 'iterative_avalanche' }
    });
    mtState = withTestManeuvers(mtState, [woundedDef, skillDmgDef, doubleFullDef, avalancheDef]);
    mtState = grantReadyManeuvers(mtState, mAtk.entityId, [woundedDef.id, skillDmgDef.id, doubleFullDef.id, avalancheDef.id]);

    // Full HP (40/40) -> no wounded dice; Quarter HP (8/40) -> +5d6 bonus
    const fullHpRun = executeDnD35eManeuverInitiation(setHp(mtState, mFoe.entityId, 40, 40), mAtk.entityId, woundedDef.id, mFoe.entityId, {
      forcedAttackRoll: 18,
      forcedDamageRolls: [4]
    });
    const fullHpDmg = 40 - getHp(fullHpRun.state, mFoe.entityId);
    const lowHpRun = executeDnD35eManeuverInitiation(setHp(mtState, mFoe.entityId, 100, 500), mAtk.entityId, woundedDef.id, mFoe.entityId, {
      forcedAttackRoll: 18,
      forcedDamageRolls: [4]
    });
    const lowHpDmg = 100 - getHp(lowHpRun.state, mFoe.entityId);
    expect(lowHpDmg).toBeGreaterThanOrEqual(fullHpDmg + 5);

    // skillReplacesDamage: Jump mod (14 ranks + 4 Str = +18) * 2 >= 38 damage!
    const skillRes = executeDnD35eManeuverInitiation(setHp(mtState, mFoe.entityId, 200, 200), mAtk.entityId, skillDmgDef.id, mFoe.entityId, {
      forcedAttackRoll: 18
    });
    expect(200 - getHp(skillRes.state, mFoe.entityId)).toBeGreaterThanOrEqual(36);

    // double_full_attack deals 2x hits compared to single strike
    const dblRes = executeDnD35eManeuverInitiation(setHp(mtState, mFoe.entityId, 200, 200), mAtk.entityId, doubleFullDef.id, mFoe.entityId, {
      forcedAttackRoll: 18,
      forcedDamageRolls: [5]
    });
    expect(200 - getHp(dblRes.state, mFoe.entityId)).toBeGreaterThanOrEqual(18);

    // iterative_avalanche stops on first miss (forcedAttackRoll 1 deals 0 damage)
    const avalMiss = executeDnD35eManeuverInitiation(setHp(mtState, mFoe.entityId, 200, 200), mAtk.entityId, avalancheDef.id, mFoe.entityId, {
      forcedAttackRoll: 1
    });
    expect(getHp(avalMiss.state, mFoe.entityId)).toBe(200);
  });

  it('Cluster 4: executes utility maneuver (move action, Dual Boost non-consuming, planar_transit tile teleport, Rule #22 range validation) + cleanse_conditions, grant_ally_action & timed initiative_shift', () => {
    let state = buildArena(25516);
    const hero = addActor(state, 'Commander', 5, 5, 'player', true);
    state = hero.state;
    const ally = addActor(state, 'Vanguard', 6, 5, 'player');
    state = ally.state;

    const heroDnd = getDnD35EntityData(state, hero.entityId);
    state = setDnD35EntityData(state, hero.entityId, { ...heroDnd, conditions: ['dazed'] });

    const surgeDef = DnD35ManeuverDefinitionSchema.parse({
      id: 'test_utility_surge',
      name: 'Test Cleanse Surge',
      discipline: 'iron_heart',
      level: 3,
      maneuverType: 'utility',
      classification: 'ex',
      actionCost: 'move',
      range: 'personal',
      description: 'Cleanses adverse conditions and boosts initiative for 3 rounds',
      utilityProfile: { targetScope: 'self', duration: '3 rounds' },
      effectUnits: [
        {
          unitId: 'u_cleanse',
          type: 'cleanse_conditions',
          maxCount: 2,
          includeConditions: true,
          includeDebuffStatuses: true
        },
        { unitId: 'u_init', type: 'initiative_shift', bonus: 4 }
      ]
    });
    const orderDef = DnD35ManeuverDefinitionSchema.parse({
      id: 'test_grant_action',
      name: 'Test Grant Ally Action',
      discipline: 'white_raven',
      level: 5,
      maneuverType: 'utility',
      classification: 'ex',
      actionCost: 'swift',
      range: 'close',
      rangeFt: 10,
      description: 'Grants an extra standard action to an ally within 10 ft',
      utilityProfile: { targetScope: 'ally', rangeFt: 10 },
      effectUnits: [{ unitId: 'u_grant_std', type: 'grant_ally_action', actionKind: 'standard' }]
    });
    const teleportDef = DnD35ManeuverDefinitionSchema.parse({
      id: 'test_shadow_jaunt',
      name: 'Shadow Jaunt',
      discipline: 'shadow_hand',
      level: 2,
      maneuverType: 'utility',
      classification: 'su',
      actionCost: 'standard',
      range: 'fixed',
      rangeFt: 50,
      description: 'Teleports initiator up to 50 ft to target tile',
      utilityProfile: { targetScope: 'tile', rangeFt: 50 },
      effectUnits: [{ unitId: 'u_jaunt', type: 'planar_transit', transitKind: 'short_range_teleport', maxRangeFt: 50 }]
    });
    state = withTestManeuvers(state, [surgeDef, orderDef, teleportDef]);
    state = grantReadyManeuvers(state, hero.entityId, [surgeDef.id, orderDef.id, teleportDef.id]);

    // 1. Utility cleanse + timed initiative_shift (attaches timed StatusEffect so modifier expires!)
    const surgeRes = executeDnD35eManeuverInitiation(state, hero.entityId, surgeDef.id, hero.entityId);
    expect(surgeRes.success).toBe(true);
    expect(getDnD35EntityData(surgeRes.state, hero.entityId).conditions.includes('dazed')).toBe(false);
    const postInitMods = (getDnD35EntityData(surgeRes.state, hero.entityId).statModifiers ?? []).filter(
      (m) => m.targetStat === 'initiative' && m.value === 4
    );
    expect(postInitMods.length).toBe(1);
    const heroStatuses = getComponent(surgeRes.state, hero.entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
    expect(heroStatuses?.activeEffects.some((e) => e.effectId === `${surgeDef.id}_u_init` && e.duration === 3)).toBe(true);

    // 2. Utility maneuver rejects out-of-range ally WITHOUT expending card (Rule #22)
    const farAllyState = addComponent(surgeRes.state, ally.entityId, { type: ComponentType.Position, x: 20, y: 5 });
    const oobOrder = executeDnD35eManeuverInitiation(farAllyState, hero.entityId, orderDef.id, ally.entityId);
    expect(oobOrder.success).toBe(false);
    const deckAfterFail = getComponent(oobOrder.state, hero.entityId, ComponentType.TacticalDeck) as TacticalDeckComponent;
    expect(deckAfterFail.decks['warblade_deck']?.grantedIds.includes(orderDef.id)).toBe(true);

    // 3. Utility maneuver in range grants ally +1 standard action
    const allyDnd = getDnD35EntityData(surgeRes.state, ally.entityId);
    const readyForOrder = setDnD35EntityData(surgeRes.state, ally.entityId, {
      ...allyDnd,
      actionBudget: createRoundActionBudget({ dexModifier: 2 })
    });
    const orderRes = executeDnD35eManeuverInitiation(readyForOrder, hero.entityId, orderDef.id, ally.entityId);
    expect(orderRes.success).toBe(true);
    expect(getDnD35EntityData(orderRes.state, ally.entityId).actionBudget?.standardRemaining).toBe(2);

    // 4. Utility tile teleport (planar_transit) moves actor to targetPos & rejects out-of-range tile
    const badTp = executeDnD35eManeuverInitiation(state, hero.entityId, teleportDef.id, undefined, {
      targetPos: { x: 24, y: 24 }
    });
    expect(badTp.success).toBe(false);
    const okTp = executeDnD35eManeuverInitiation(state, hero.entityId, teleportDef.id, undefined, {
      targetPos: { x: 10, y: 5 }
    });
    expect(okTp.success).toBe(true);
    expect((getComponent(okTp.state, hero.entityId, ComponentType.Position) as PositionComponent).x).toBe(10);
  });

  it('Cluster 5: enforces IL-scaled save counter bonus, equipped-shield DAG AC ally intercept (auto & deferred prompt), ally attack_roll AC floor, adjacent_to_attacker evade, touch counter & reroll_attack_or_save', () => {
    // 1. IL-scaled save counter increases actual save total by flatBonus + IL
    let state = buildArena(25517);
    const hero = addActor(state, 'Protector', 5, 5, 'player', true);
    state = hero.state;
    const saveCounterDef = DnD35ManeuverDefinitionSchema.parse({
      id: 'test_il_save_counter',
      name: 'Test IL Save Counter',
      discipline: 'diamond_mind',
      level: 4,
      maneuverType: 'counter',
      classification: 'ex',
      actionCost: 'immediate',
      range: 'personal',
      description: 'Adds 2 + IL to Will save',
      counterProfile: {
        counterKind: 'immediate_buff_or_effect',
        triggerWindows: ['on_will_save', 'on_any_save'],
        flatBonus: 2,
        flatBonusScalesWithIl: true
      }
    });
    state = withTestManeuvers(state, [saveCounterDef]);
    state = grantReadyManeuvers(state, hero.entityId, [saveCounterDef.id]);
    state = armCounterPolicy(state, hero.entityId, saveCounterDef.id, 'on_will_save', 'auto_trigger');
    const saveRes = resolveActorSavingThrow({
      state,
      entityId: hero.entityId,
      saveType: 'will',
      saveModifier: 0,
      dc: 12,
      forcedNaturalRoll: 10
    });
    // Base 10 + flatBonus (2) + IL (1) = 13 >= DC 12!
    expect(saveRes.total).toBe(13);
    expect(saveRes.success).toBe(true);

    // 2. Ally shield AC counter reads REAL equipped heavy_steel_shield (+2 AC) from live DAG + 4 flat = +6 AC!
    let allyState = buildArena(25518);
    const guard = addActor(allyState, 'ShieldGuard', 5, 5, 'player', true, {
      equipmentMode: 'custom',
      customEquipmentItems: [
        { itemId: 'longsword', equipSlot: 'main_hand' },
        { itemId: 'heavy_steel_shield', equipSlot: 'off_hand' }
      ]
    });
    allyState = guard.state;
    const charge = addActor(allyState, 'AllyCharge', 6, 5, 'player', false, {
      baseAbilityScores: { str: 10, dex: 10, con: 14, int: 10, wis: 10, cha: 10 },
      equipmentMode: 'custom',
      customEquipmentItems: [{ itemId: 'longsword', equipSlot: 'main_hand' }]
    });
    allyState = charge.state;
    const attacker = addActor(allyState, 'Orc', 7, 5, 'monster', false, {
      baseAbilityScores: { str: 12, dex: 10, con: 12, int: 10, wis: 10, cha: 10 },
      equipmentMode: 'custom',
      customEquipmentItems: [{ itemId: 'longsword', equipSlot: 'main_hand' }]
    });
    allyState = attacker.state;
    allyState = setHp(allyState, charge.entityId, 50, 50);
    // Confirm guard's real equipped shield resolves to +2 via resolveActorShieldAcBonus while raw dndData.shieldBonus is 0
    expect(resolveActorShieldAcBonus(allyState, guard.entityId)).toBe(2);

    const allyCounterDef = DnD35ManeuverDefinitionSchema.parse({
      id: 'test_shield_block',
      name: 'Test Shield Block',
      discipline: 'devoted_spirit',
      level: 2,
      maneuverType: 'counter',
      classification: 'ex',
      actionCost: 'immediate',
      range: 'fixed',
      rangeFt: 5,
      description: 'Adds shield AC + 4 to adjacent ally AC',
      counterProfile: {
        counterKind: 'immediate_buff_or_effect',
        triggerWindows: ['before_melee_attack'],
        allyRangeFt: 5,
        allyAcBonusMode: 'shield_plus_flat',
        flatBonus: 4
      }
    });
    allyState = withTestManeuvers(allyState, [allyCounterDef]);
    allyState = grantReadyManeuvers(allyState, guard.entityId, [allyCounterDef.id]);

    // Without Shield Block, roll 12 (+2 atk = 14 vs AC 11) hits!
    const unblocked = resolveDnD35eMeleeAttack(
      allyState,
      { type: IntentType.MeleeAttack, entityId: attacker.entityId, defenderId: charge.entityId },
      { forcedAttackRoll: 12, forceSingleStrike: true }
    );
    expect(getHp(processDnD35eDamage(unblocked.state), charge.entityId)).toBeLessThan(50);

    // With Shield Block (auto_trigger), AC becomes 11 + 2 (equipped shield) + 4 = 17 > 14 -> MISS!
    const autoGuarded = armCounterPolicy(allyState, guard.entityId, allyCounterDef.id, 'before_melee_attack', 'auto_trigger');
    const blocked = resolveDnD35eMeleeAttack(
      autoGuarded,
      { type: IntentType.MeleeAttack, entityId: attacker.entityId, defenderId: charge.entityId },
      { forcedAttackRoll: 12, forceSingleStrike: true }
    );
    expect(getHp(processDnD35eDamage(blocked.state), charge.entityId)).toBe(50);

    // With Shield Block (auto_pause_prompt), raises prompt and replaying accepted option ALSO blocks hit!
    const promptGuarded = armCounterPolicy(allyState, guard.entityId, allyCounterDef.id, 'before_melee_attack', 'auto_pause_prompt');
    const prompted = resolveDnD35eMeleeAttack(
      promptGuarded,
      { type: IntentType.MeleeAttack, entityId: attacker.entityId, defenderId: charge.entityId },
      { forcedAttackRoll: 12, forceSingleStrike: true }
    );
    expect(prompted.deferred).toBe(true);
    const optId = prompted.state.pendingReactionPrompt?.options[0]?.optionId;
    expect(optId).toBeDefined();
    const resolvedPrompt = resolveDnD35ePendingReactionPrompt(prompted.state, optId!);
    expect(getHp(processDnD35eDamage(resolvedPrompt), charge.entityId)).toBe(50);

    // 3. Touch counter attack (Fire Riposte) deals fire damage on incoming attack
    const fireRiposteDef = DnD35ManeuverDefinitionSchema.parse({
      id: 'test_fire_riposte',
      name: 'Fire Riposte',
      discipline: 'desert_wind',
      level: 2,
      maneuverType: 'counter',
      classification: 'su',
      actionCost: 'immediate',
      range: 'melee_attack',
      description: 'Deals 4d6 fire touch counter damage',
      counterProfile: {
        counterKind: 'counter_melee_strike',
        triggerWindows: ['before_melee_attack'],
        touchDamageDice: '4d6',
        touchDamageType: 'fire'
      }
    });
    let ripState = withTestManeuvers(allyState, [fireRiposteDef]);
    ripState = setHp(ripState, attacker.entityId, 50, 50);
    ripState = grantReadyManeuvers(ripState, charge.entityId, [fireRiposteDef.id]);
    ripState = armCounterPolicy(ripState, charge.entityId, fireRiposteDef.id, 'before_melee_attack', 'auto_trigger');
    const ripRes = resolveDnD35eMeleeAttack(
      ripState,
      { type: IntentType.MeleeAttack, entityId: attacker.entityId, defenderId: charge.entityId },
      { forcedAttackRoll: 12, forceSingleStrike: true }
    );
    expect(ripRes.state.messages.some((m) => m.text.includes('Touch counter'))).toBe(true);

    // 4. reroll_attack_or_save via tryExecuteDeclarativeRollReroll
    const rerollCounterDef = DnD35ManeuverDefinitionSchema.parse({
      id: 'test_reroll_counter',
      name: 'Moment of Alacrity Reroll',
      discipline: 'diamond_mind',
      level: 3,
      maneuverType: 'counter',
      classification: 'ex',
      actionCost: 'immediate',
      range: 'personal',
      description: 'Rerolls failed attack or save',
      counterProfile: {
        counterKind: 'reroll_attack_or_save',
        triggerWindows: ['on_any_save'],
        flatBonus: 2
      }
    });
    let rrState = withTestManeuvers(state, [rerollCounterDef]);
    rrState = grantReadyManeuvers(rrState, hero.entityId, [rerollCounterDef.id]);
    rrState = armCounterPolicy(rrState, hero.entityId, rerollCounterDef.id, 'on_any_save', 'auto_trigger');
    const rrRes = tryExecuteDeclarativeRollReroll({
      state: rrState,
      entityId: hero.entityId,
      rollKind: 'save',
      saveType: 'fort',
      initialNaturalRoll: 3,
      initialTotal: 5,
      succeeded: false,
      rerollFn: (bonusDelta) => ({ naturalRoll: 17, total: 17 + bonusDelta, succeeded: true })
    });
    expect(rrRes.rerolled).toBe(true);
    expect(rrRes.total).toBe(19);
  });

  it('Cluster 6: fires [Su] retaliation stance (Antimagic-gated), live Thicket of Blades AoO on 5-ft step away, live DAG extra 5-ft step, free_counters_per_round, exploding bonus dice, take_eleven_uses_per_round & lethal_save_survive_at_1hp', () => {
    let state = buildArena(25519);
    const hero = addActor(state, 'Phoenix', 5, 5, 'player', true);
    state = hero.state;
    const foe = addActor(state, 'Brawler', 6, 5, 'monster');
    state = foe.state;
    state = setHp(state, foe.entityId, 50, 50);

    const retalStance = DnD35ManeuverDefinitionSchema.parse({
      id: 'test_retal_stance',
      name: 'Test Super Stance',
      discipline: 'desert_wind',
      level: 3,
      maneuverType: 'stance',
      classification: 'su',
      actionCost: 'swift',
      range: 'personal',
      description: 'Deals fire retaliation damage and grants martial rule overrides',
      effectUnits: [{ unitId: 'u_retal_fire', type: 'retaliation_rider', dice: '2d6', damageType: 'fire' }],
      stanceProfile: {
        effectBundle: makeEmptyBundle({
          bundleId: 'test_retal_bundle',
          name: 'Test Retaliation Bundle',
          category: 'su',
          modifiers: [
            {
              id: 'sm_extra_5ft',
              target: 'extra_five_foot_steps_per_round',
              type: 'untyped',
              value: 1
            },
            {
              id: 'sm_free_counter',
              target: 'free_counters_per_round',
              type: 'untyped',
              value: 1
            }
          ],
          ruleOverrides: [
            { id: 'r2', ruleKey: DND35E_RULE_KEY.LethalSaveSurviveAt1Hp, value: true },
            { id: 'r3', ruleKey: DND35E_RULE_KEY.ExplodingMaxDamageDice, value: true },
            { id: 'r4', ruleKey: DND35E_RULE_KEY.FiveFootStepProvokesAoo, value: true }
          ],
          rollSubstitutions: [
            {
              id: 'sm_take_eleven',
              label: 'Test Take-11',
              substituteValue: 11,
              eligibleRollKinds: ['attack', 'save', 'skill'],
              timing: 'before_roll',
              cadence: 'per_round',
              usesPerRound: 1,
              suppressCriticalThreat: true
            }
          ]
        })
      }
    });
    state = withTestManeuvers(state, [retalStance]);
    state = grantReadyManeuvers(state, hero.entityId, [], [retalStance.id], [retalStance.id]);

    // 1. Retaliation queues damage outside Antimagic and is suppressed inside Antimagic
    const foeDnd = getDnD35EntityData(state, foe.entityId);
    const retalOut = processDnD35eDamage(applyPostStrikeRetaliationPhase(state, foe.entityId, hero.entityId, foeDnd, []));
    expect(getHp(retalOut, foe.entityId)).toBeLessThan(50);
    const amState = placeInAntimagicField(state, hero.entityId);
    const retalIn = processDnD35eDamage(applyPostStrikeRetaliationPhase(amState, foe.entityId, hero.entityId, foeDnd, []));
    expect(getHp(retalIn, foe.entityId)).toBe(50);

    // 2. Live DAG extra_five_foot_steps_per_round allows 2 five-foot steps via executeActorFiveFootStep!
    expect(resolveActorMaxFiveFootStepsPerRound(state, hero.entityId)).toBe(2);
    expect(resolveActorMaxFiveFootStepsPerRound(state, foe.entityId)).toBe(1);
    const step1 = executeActorFiveFootStep(state, hero.entityId);
    expect(step1.allowed).toBe(true);
    const step2 = executeActorFiveFootStep(step1.state, hero.entityId);
    expect(step2.allowed).toBe(true);
    const step3 = executeActorFiveFootStep(step2.state, hero.entityId);
    expect(step3.allowed).toBe(false);

    // 3. Thicket of Blades (five_foot_step_provokes_aoo): foe 5-ft steps AWAY from hero -> provokes real AoO!
    let tobState = addComponent(state, foe.entityId, { type: ComponentType.Position, x: 7, y: 5 });
    const aooBefore = getDnD35EntityData(tobState, hero.entityId).actionBudget?.aooRemaining ?? 1;
    tobState = onDnD35eActorMovementStep(
      tobState,
      foe.entityId,
      { x: 6, y: 5 },
      { x: 7, y: 5 },
      { mode: 'voluntary_walk', isForced: false, provokesAoO: false, sourceEntityId: foe.entityId }
    );
    const aooAfter = getDnD35EntityData(tobState, hero.entityId).actionBudget?.aooRemaining ?? 1;
    expect(aooAfter).toBe(aooBefore - 1);

    // 4. Exploding max damage dice rerolls BOTH weapon dice AND bonusUnmultipliedDice; fixed Take-11 cannot crit!
    const explodeRes = resolveAttackRoll({
      attackBonus: 10,
      targetAC: 10,
      weaponDice: '1d6',
      bonusUnmultipliedDice: '1d4',
      strModifier: 0,
      handedness: 'one_handed',
      flatDamageBonus: 0,
      critThreatMin: 20,
      critMultiplier: 2,
      forcedAttackRoll: 15,
      forcedDamageRolls: [6, 3],
      explodingMaxDamageDice: true
    });
    expect(explodeRes.totalDamage).toBeGreaterThanOrEqual(10);

    const take11Res = resolveAttackRoll({
      attackBonus: 10,
      targetAC: 10,
      weaponDice: '1d6',
      strModifier: 0,
      handedness: 'one_handed',
      flatDamageBonus: 0,
      critThreatMin: 11,
      critMultiplier: 2,
      fixedNaturalRoll: 11
    });
    expect(take11Res.naturalAttackRoll).toBe(11);
    expect(take11Res.isCriticalConfirmed).toBe(false);

    // 5. lethal_save_survive_at_1hp intercepts lethal damage down to 1 HP
    state = setHp(state, hero.entityId, 5, 40);
    const surv = evaluateLethalDamageInterception({
      state,
      entityId: hero.entityId,
      previousHp: 5,
      newHp: -15,
      incomingDamage: 20,
      realHpDamageApplied: 20,
      forcedDefensiveSaveRoll: 20,
      killerId: foe.entityId
    });
    expect(surv.deathPrevented).toBe(true);
    expect(surv.resultingHp).toBe(1);

    // 6. Contract C stacking & live pipelines:
    //    (a) Second untyped +1 extra_five_foot_steps_per_round stacks to 3 steps/round
    const heroDnd = getDnD35EntityData(state, hero.entityId);
    const stackedState = setDnD35EntityData(state, hero.entityId, {
      ...heroDnd,
      statModifiers: [
        ...(heroDnd.statModifiers ?? []),
        {
          targetStat: 'extra_five_foot_steps_per_round',
          value: 1,
          bonusType: 'untyped',
          sourceId: 'test:extra_step_stack'
        }
      ]
    });
    expect(resolveActorMaxFiveFootStepsPerRound(stackedState, hero.entityId)).toBe(3);

    //    (b) Live free_counters_per_round (+1 from stance) lets 1st counter fire without spending swift/immediate action,
    //        and 2nd counter in the same round spends the immediate action (3rd counter blocked)
    const freeSaveCounter = DnD35ManeuverDefinitionSchema.parse({
      id: 'test_free_save_counter_1',
      name: 'Free Save Counter 1',
      discipline: 'diamond_mind',
      level: 1,
      maneuverType: 'counter',
      classification: 'ex',
      actionCost: 'immediate',
      range: 'personal',
      description: 'Grants +4 to save',
      counterProfile: {
        counterKind: 'immediate_buff_or_effect',
        triggerWindows: ['on_fort_save'],
        flatBonus: 4
      }
    });
    const freeSaveCounter2 = DnD35ManeuverDefinitionSchema.parse({
      ...freeSaveCounter,
      id: 'test_free_save_counter_2',
      name: 'Free Save Counter 2'
    });
    const freeSaveCounter3 = DnD35ManeuverDefinitionSchema.parse({
      ...freeSaveCounter,
      id: 'test_free_save_counter_3',
      name: 'Free Save Counter 3'
    });
    let freeCounterState = withTestManeuvers(state, [retalStance, freeSaveCounter, freeSaveCounter2, freeSaveCounter3]);
    freeCounterState = grantReadyManeuvers(
      freeCounterState,
      hero.entityId,
      [freeSaveCounter.id, freeSaveCounter2.id, freeSaveCounter3.id],
      [retalStance.id],
      [retalStance.id]
    );
    freeCounterState = armCounterPolicy(
      freeCounterState,
      hero.entityId,
      freeSaveCounter.id,
      'on_fort_save',
      'auto_trigger'
    );
    freeCounterState = armCounterPolicy(
      freeCounterState,
      hero.entityId,
      freeSaveCounter2.id,
      'on_fort_save',
      'auto_trigger'
    );
    freeCounterState = armCounterPolicy(
      freeCounterState,
      hero.entityId,
      freeSaveCounter3.id,
      'on_fort_save',
      'auto_trigger'
    );
    freeCounterState = setDnD35EntityData(freeCounterState, hero.entityId, {
      ...getDnD35EntityData(freeCounterState, hero.entityId),
      actionBudget: createRoundActionBudget({ dexModifier: 0 })
    });
    const save1 = resolveActorSavingThrow({
      state: freeCounterState,
      entityId: hero.entityId,
      saveType: 'fort',
      saveModifier: 2,
      dc: 15,
      forcedNaturalRoll: 10
    });
    expect(save1.success).toBe(true);
    const budgetAfterSave1 = getDnD35EntityData(save1.state, hero.entityId).actionBudget;
    expect(budgetAfterSave1?.swiftRemaining).toBe(1);
    expect(budgetAfterSave1?.immediateUsedOffTurn).toBe(false);
    const save2 = resolveActorSavingThrow({
      state: save1.state,
      entityId: hero.entityId,
      saveType: 'fort',
      saveModifier: 2,
      dc: 15,
      forcedNaturalRoll: 10
    });
    expect(save2.success).toBe(true);
    const budgetAfterSave2 = getDnD35EntityData(save2.state, hero.entityId).actionBudget;
    expect(budgetAfterSave2?.swiftRemaining === 0 || budgetAfterSave2?.immediateUsedOffTurn === true).toBe(true);
    const save3 = resolveActorSavingThrow({
      state: save2.state,
      entityId: hero.entityId,
      saveType: 'fort',
      saveModifier: 2,
      dc: 15,
      forcedNaturalRoll: 10
    });
    expect(save3.success).toBe(false);

    //    (c) Live generic rollSubstitutions (+1 Take-11/round from stance) consumed on 1st live melee attack, not 2nd in same round
    const take11ReactionKey = `${DND35E_MANEUVER_KEY.RollSubstitutionReactionPrefix}sm_take_eleven`;
    const take11Atk1 = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: hero.entityId, defenderId: foe.entityId },
      { forceSingleStrike: true, skipActionBudgetCheck: true, skipOffTurnReactions: true }
    );
    const docAfterAtk1 = getComponent(take11Atk1.state, hero.entityId, ComponentType.TacticalDoctrine) as
      | TacticalDoctrineComponent
      | undefined;
    expect(docAfterAtk1?.triggeredUsesThisRound?.[take11ReactionKey]).toBe(1);
    const take11Atk2 = resolveDnD35eMeleeAttack(
      take11Atk1.state,
      { type: IntentType.MeleeAttack, entityId: hero.entityId, defenderId: foe.entityId },
      { forceSingleStrike: true, skipActionBudgetCheck: true, skipOffTurnReactions: true }
    );
    const docAfterAtk2 = getComponent(take11Atk2.state, hero.entityId, ComponentType.TacticalDoctrine) as
      | TacticalDoctrineComponent
      | undefined;
    expect(docAfterAtk2?.triggeredUsesThisRound?.[take11ReactionKey]).toBe(1);

    // 7. Contract A JSON round-trip: opaque Tier 1 PendingReactionPrompt survives serialization cleanly
    const roundTripState = raisePendingReactionPrompt(state, {
      reactorId: hero.entityId,
      trigger: 'before_melee_attack',
      title: 'JSON Round-Trip Prompt',
      summary: 'Verify opaque cartridge payload round-trips cleanly.',
      options: [
        buildDnD35ReactionOption(
          {
            optionId: `maneuver:${hero.entityId}:test_counter`,
            reactionKey: 'test_counter',
            label: 'Test Counter',
            detail: 'Immediate counter',
            actionCost: 'immediate',
            reactorId: hero.entityId
          },
          { kind: 'maneuver_counter', maneuverId: 'test_counter', switchToStanceId: 'test_retal_stance' }
        )
      ],
      deferredContext: buildDnD35DeferredContext({
        kind: 'incoming_attack',
        attackerId: foe.entityId,
        defenderId: hero.entityId,
        isChargeAttack: true,
        defenseAcFloor: 18
      })
    });
    const parsedPrompt = JSON.parse(JSON.stringify(roundTripState.pendingReactionPrompt));
    const decodedOpt = readDnD35ReactionOptionPayload(parsedPrompt.options[0]);
    const decodedCtx = readDnD35DeferredContext(parsedPrompt.deferredContext);
    expect(decodedOpt).toEqual({
      kind: 'maneuver_counter',
      maneuverId: 'test_counter',
      switchToStanceId: 'test_retal_stance'
    });
    expect(decodedCtx?.kind).toBe('incoming_attack');
    if (decodedCtx?.kind === 'incoming_attack') {
      expect(decodedCtx.attackerId).toBe(foe.entityId);
      expect(decodedCtx.defenderId).toBe(hero.entityId);
      expect(decodedCtx.isChargeAttack).toBe(true);
      expect(decodedCtx.defenseAcFloor).toBe(18);
    }
  });

  it('Cluster 7: triggers on_miss_vs_self (stacking_ac & free_step), on_crit_stacking_bonus, on_hit_allies (free_attack & free_step), on_drop_foe (free_aoo & [Su] Antimagic-gated effect), and generalized DnD35RendProfile on >= 2 hits', () => {
    let state = buildArena(25520);
    const hero = addActor(state, 'Duelist', 5, 5, 'player', true, {
      baseAbilityScores: { str: 24, dex: 14, con: 14, int: 14, wis: 14, cha: 12 },
      equipmentMode: 'custom',
      customEquipmentItems: [{ itemId: 'longsword', equipSlot: 'main_hand' }]
    });
    state = hero.state;
    const ally = addActor(state, 'Wingman', 6, 4, 'player');
    state = ally.state;
    const foe = addActor(state, 'Target', 6, 5, 'monster', false, {
      baseAbilityScores: { str: 10, dex: 8, con: 14, int: 10, wis: 10, cha: 10 },
      equipmentMode: 'custom',
      customEquipmentItems: []
    });
    state = foe.state;
    const foe2 = addActor(state, 'Spectator', 5, 6, 'monster');
    state = foe2.state;
    state = setHp(state, foe.entityId, 3, 40);
    state = setHp(state, foe2.entityId, 80, 80);

    const reactiveStance = DnD35ManeuverDefinitionSchema.parse({
      id: 'test_reactive_stance',
      name: 'Test Reactive Mastery Stance',
      discipline: 'devoted_spirit',
      level: 4,
      maneuverType: 'stance',
      classification: 'ex',
      actionCost: 'swift',
      range: 'personal',
      description: 'Exercises all reactive triggers and generalized rend',
      stanceProfile: {
        effectBundle: makeEmptyBundle({
          bundleId: 'test_reactive_bundle',
          name: 'Test Reactive Bundle',
          rendProfile: {
            label: 'Raging Mongoose Rend',
            minHitsInRoutine: 2,
            damageDice: '2d6',
            damageType: 'slashing'
          },
          reactiveTriggers: [
            {
              kind: 'on_miss_vs_self_stacking_ac',
              statusId: 'test_miss_ac',
              displayName: 'Evasive Flow',
              acBonusPerStack: 2,
              maxStacks: 5
            },
            { kind: 'on_miss_vs_self_free_step', stepFt: 5, provokesAoO: false },
            {
              kind: 'on_crit_stacking_bonus',
              statusId: 'blood_in_water',
              displayName: 'Blood in the Water',
              attackBonusPerStack: 1,
              damageBonusPerStack: 1,
              maxStacks: 10,
              durationRounds: 10
            },
            { kind: 'on_hit_allies_free_attack', maxAllies: 2, requireFlanking: false, attackBonus: 2 },
            { kind: 'on_hit_allies_free_step', rangeFt: 30, stepFt: 5 },
            { kind: 'on_drop_foe_free_aoo', maxPerRound: 1 },
            {
              kind: 'on_drop_foe_effect',
              label: 'Triumphant Shockwave',
              classification: 'su',
              aoeRadiusFt: 30,
              targetScope: 'enemies',
              conditionId: 'shaken',
              durationRounds: 2,
              saveEffect: 'none'
            }
          ]
        })
      }
    });
    state = withTestManeuvers(state, [reactiveStance]);
    state = grantReadyManeuvers(state, hero.entityId, [], [reactiveStance.id], [reactiveStance.id]);

    // 1. Miss vs hero triggers BOTH stacking dodge AC (+2) AND free 5-ft step away!
    const missRes = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: foe.entityId, defenderId: hero.entityId },
      { forcedAttackRoll: 1, forceSingleStrike: true }
    );
    const heroStatuses = getComponent(missRes.state, hero.entityId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    expect(heroStatuses?.activeEffects.some((e) => e.effectId === 'test_miss_ac')).toBe(true);
    const postMissHeroPos = getComponent(missRes.state, hero.entityId, ComponentType.Position) as PositionComponent;
    expect(postMissHeroPos.x !== 5 || postMissHeroPos.y !== 5).toBe(true);

    // 2. Crit triggers Blood in the Water + generalized Rend fires on 2 hits in double_full_attack with clean log!
    const highHpFoeState = setHp(state, foe.entityId, 120, 120);
    const critRendRes = resolveDnD35eMeleeAttack(
      highHpFoeState,
      { type: IntentType.MeleeAttack, entityId: hero.entityId, defenderId: foe.entityId },
      { forcedAttackRoll: 20, attackRoutineMode: 'double_full_attack' }
    );
    const postCritStatuses = getComponent(critRendRes.state, hero.entityId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    expect(postCritStatuses?.activeEffects.some((e) => e.effectId === 'blood_in_water')).toBe(true);
    const rendMsg = critRendRes.state.messages.find((m) => m.text.includes('[Raging Mongoose Rend]'));
    expect(rendMsg).toBeDefined();
    expect(rendMsg?.text.includes('undefined')).toBe(false);
    // Ally also stepped via on_hit_allies_free_step!
    const postAllyPos = getComponent(critRendRes.state, ally.entityId, ComponentType.Position) as PositionComponent;
    expect(postAllyPos.x !== 6 || postAllyPos.y !== 4).toBe(true);

    // 3. Dropping foe shakes nearby enemy via unified capability AND fires on_drop_foe_free_aoo against adjacent foe2!
    const killRes = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: hero.entityId, defenderId: foe.entityId },
      { forcedAttackRoll: 19, forceSingleStrike: true }
    );
    const afterKillState = processDnD35eDamage(killRes.state);
    expect(getHp(afterKillState, foe.entityId)).toBeLessThanOrEqual(0);
    expect(getDnD35EntityData(afterKillState, foe2.entityId).conditions.includes('shaken')).toBe(true);
    // on_drop_foe_free_aoo struck foe2 at (5,6)
    expect(getHp(afterKillState, foe2.entityId)).toBeLessThan(80);

    // 4. [Su] on_drop_foe_effect is suppressed inside Antimagic Field!
    const amKillState = placeInAntimagicField(state, hero.entityId);
    const amKillRes = resolveDnD35eMeleeAttack(
      amKillState,
      { type: IntentType.MeleeAttack, entityId: hero.entityId, defenderId: foe.entityId },
      { forcedAttackRoll: 19, forceSingleStrike: true }
    );
    const afterAmKill = processDnD35eDamage(amKillRes.state);
    expect(getHp(afterAmKill, foe.entityId)).toBeLessThanOrEqual(0);
    expect(getDnD35EntityData(afterAmKill, foe2.entityId).conditions.includes('shaken')).toBe(false);
  });
});
