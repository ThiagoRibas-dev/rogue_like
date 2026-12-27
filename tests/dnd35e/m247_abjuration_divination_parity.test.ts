/**
 * @file Authentic live-pipeline integration tests for Milestone 247 —
 * Spells (Abjuration & Divination Parity), Unified `interactionWards`,
 * Tag-Driven Mental Control Suspension, Finite DR/Ability Absorption,
 * `information_query` Divinations, Substance Detection on Spells, and M236 Handoffs.
 */

import { describe, expect, it } from 'bun:test';
import { resolve } from 'node:path';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import type { CharacterCreationDraft } from '../../src/rulesets/dnd35e/builder/builder_types.ts';
import { resolveDnD35eMeleeAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import {
  evaluateDnD35eEntityDAG,
  isDnD35ActorImmuneToFlatFooted
} from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { processDnD35eDamage } from '../../src/rulesets/dnd35e/cartridge/dnd35e_damage_processor.ts';
import { resolveDnD35eRangedAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_ranged_adapter.ts';
import { applyDnD35eAbilityLossToActor } from '../../src/rulesets/dnd35e/combat/ability_loss_helper.ts';
import {
  breakWardsOnHostileAction,
  evaluateIncomingInteractionWards
} from '../../src/rulesets/dnd35e/combat/interaction_ward_resolver.ts';
import { resolveActorSavingThrow } from '../../src/rulesets/dnd35e/combat/saving_throw_resolver.ts';
import { resolveDnD35eCommandAuthorityProfile } from '../../src/rulesets/dnd35e/companions/command_authority_profile.ts';
import { DND35E_STAT_TARGET } from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { dnd35eRulesetContract } from '../../src/rulesets/dnd35e/dnd35e_ruleset.ts';
import { executeAuraDetectionSweep } from '../../src/rulesets/dnd35e/magic/aura_detection_resolver.ts';
import { executeDnD35eSpellCast } from '../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { resolveActorCombatConcealment } from '../../src/rulesets/dnd35e/spatial/sense_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { processMoveIntent } from '../../src/systems/movement.system.ts';
import {
  collectSuspendedStatusSets,
  isStatusEffectSuspended
} from '../../src/systems/status/status_condition_semantics.ts';
import {
  ComponentType,
  toItemInstanceId,
  type DamageComponent,
  type EquipmentComponent,
  type FieldComponent,
  type FighterComponent,
  type InventoryComponent,
  type MemoryComponent,
  type PositionComponent,
  type StatusEffectsComponent,
  type TagsComponent,
  type TrapComponent
} from '../../src/types/components.types.ts';
import { GameEventType } from '../../src/types/events.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { buildSrcConsumerIndex } from '../../scripts/audit-content-parity/src_consumer_index.ts';
import { scanDnD35eRuleset } from '../../scripts/audit-content-parity/ruleset_checks.ts';
import { createLiveDnD35eActor, levelUpActorTo } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildM247Arena(): GameState {
  initRNG(247001);
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  return buildOpenArenaState(campaign, { width: 30, height: 30, playerX: 5, playerY: 5 }).state;
}

function makeDraft(
  overrides: Partial<CharacterCreationDraft> & { readonly classId: string }
): CharacterCreationDraft {
  return {
    characterName: 'M247 Actor',
    raceId: 'human',
    alignment: 'NG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 48,
    baseAbilityScores: { str: 14, dex: 14, con: 14, int: 20, wis: 20, cha: 20 },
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

function castFreeSpell(
  state: GameState,
  casterId: EntityId,
  targetPos: { readonly x: number; readonly y: number },
  classId: string,
  spellId: string,
  opts?: {
    readonly casterLevelOverride?: number;
    readonly targetItemEntityId?: EntityId;
    readonly isSpellLikeAbility?: boolean;
  }
): { readonly state: GameState; readonly success: boolean } {
  const dnd = getDnD35EntityData(state, casterId);
  const refreshed = setDnD35EntityData(state, casterId, {
    ...dnd,
    actionBudget: createRoundActionBudget({})
  });
  return executeDnD35eSpellCast(refreshed, casterId, targetPos, {
    classId,
    spellId,
    bypassSlotSpend: true,
    bypassActionCost: true,
    ...(opts?.casterLevelOverride !== undefined ? { casterLevelOverride: opts.casterLevelOverride } : {}),
    ...(opts?.targetItemEntityId !== undefined ? { targetItemEntityId: opts.targetItemEntityId } : {}),
    ...(opts?.isSpellLikeAbility !== undefined ? { isSpellLikeAbility: opts.isSpellLikeAbility } : {})
  });
}

function placeAntimagicField(state: GameState, x: number, y: number, radiusFt = 10): { state: GameState; id: EntityId } {
  const [s1, fieldId] = createEntity(state);
  let next = addComponent(s1, fieldId, {
    type: ComponentType.Position,
    x,
    y
  } satisfies PositionComponent);
  next = addComponent(next, fieldId, {
    type: ComponentType.Field,
    fieldType: 'antimagic_field',
    intensity: 11,
    duration: 100,
    radiusFt,
    blocksLoS: false,
    blocksLoE: false,
    suppressedTags: ['magic']
  } satisfies FieldComponent);
  return { state: next, id: fieldId };
}

describe('Milestone 247 — Abjuration & Divination Parity', () => {
  it('1. Alignment wards suspend & resume mental control, scope +2 AC/saves, enforce SR & manufactured-weapon rules, and use ward_only breakScope', () => {
    let state = buildM247Arena();
    const clericRes = spawnActor(
      state,
      makeDraft({ characterName: 'Cleric', classId: 'cleric', alignment: 'LG' }),
      { x: 10, y: 10, level: 9, isPlayer: true, hp: 60, maxHp: 60 }
    );
    state = clericRes.state;
    const clericId = clericRes.id;

    const evilCasterRes = spawnActor(
      state,
      makeDraft({ characterName: 'Evil Wizard', classId: 'wizard', alignment: 'CE' }),
      { x: 12, y: 10, faction: 'monster', level: 9, hp: 40, maxHp: 40 }
    );
    state = evilCasterRes.state;
    const evilCasterId = evilCasterRes.id;

    const goodAllyRes = spawnActor(
      state,
      makeDraft({ characterName: 'Good Fighter', classId: 'fighter', alignment: 'LG' }),
      { x: 11, y: 10, level: 5, hp: 50, maxHp: 50 }
    );
    state = goodAllyRes.state;
    const goodAllyId = goodAllyRes.id;

    const domStatusComp: StatusEffectsComponent = {
      type: ComponentType.StatusEffects,
      activeEffects: [
        {
          effectId: 'spell:dominate_person',
          duration: 10,
          sourceEntityId: evilCasterId,
          displayName: 'Dominate Person',
          linkedConditionId: 'dominated',
          grantedTags: ['condition:dominated', 'effect:mental_control'],
          polarity: 'debuff'
        }
      ]
    };
    state = addComponent(state, clericId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: evilCasterId,
      role: 'companion',
      tags: []
    });
    state = addComponent(state, clericId, domStatusComp);

    const preAuth = resolveDnD35eCommandAuthorityProfile(state, evilCasterId, clericId);
    expect(preAuth.unconditionalCompliance).toBe(true);
    expect(preAuth.domains.battle).not.toBe('none');

    // Cast Protection from Evil on self
    const protRes = castFreeSpell(state, clericId, { x: 10, y: 10 }, 'cleric', 'protection_from_evil', {
      casterLevelOverride: 5
    });
    expect(protRes.success).toBe(true);
    state = protRes.state;

    // Dominated is suspended, NOT deleted
    const statusAfter = getComponent(state, clericId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(statusAfter.activeEffects.some((e) => e.effectId === 'spell:dominate_person')).toBe(true);
    const suspendedSets = collectSuspendedStatusSets(statusAfter.activeEffects);
    const domEff = statusAfter.activeEffects.find((e) => e.effectId === 'spell:dominate_person')!;
    expect(isStatusEffectSuspended(domEff, undefined, suspendedSets)).toBe(true);
    expect(resolveDnD35eCommandAuthorityProfile(state, evilCasterId, clericId).unconditionalCompliance).toBe(false);

    // +2 deflection AC & +2 resistance saves apply against evil, NOT against good
    const vsEvilDag = evaluateDnD35eEntityDAG(state, clericId, { targetTags: ['alignment:evil', 'alignment:CE'] })!;
    const vsGoodDag = evaluateDnD35eEntityDAG(state, clericId, { targetTags: ['alignment:good', 'alignment:LG'] })!;
    expect(vsEvilDag.dagResult.acBreakdown.fullAC - vsGoodDag.dagResult.acBreakdown.fullAC).toBe(2);
    expect(vsEvilDag.dagResult.saves.will - vsGoodDag.dagResult.saves.will).toBe(2);

    // Summoned evil creature attempting natural melee contact is hedged out
    const summonedEvilRes = spawnActor(
      state,
      makeDraft({ characterName: 'Summoned Imp', classId: 'fighter', alignment: 'CE' }),
      { x: 10, y: 11, faction: 'monster', level: 2, hp: 20, maxHp: 20 }
    );
    state = summonedEvilRes.state;
    const summonedEvilId = summonedEvilRes.id;
    state = addComponent(state, summonedEvilId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: evilCasterId,
      role: 'companion',
      tags: ['summon']
    });

    const clericHpBeforeEvil = (getComponent(state, clericId, ComponentType.Fighter) as FighterComponent).hp;
    const blockedMelee = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: summonedEvilId, defenderId: clericId },
      { forcedAttackRoll: 20, skipActionBudgetCheck: true }
    );
    expect(blockedMelee.state.messages.some((m) => m.text.includes('Protection from Evil'))).toBe(true);
    expect((getComponent(blockedMelee.state, clericId, ComponentType.Fighter) as FighterComponent).hp).toBe(
      clericHpBeforeEvil
    );

    // Summoned evil creature with SR 20: CL 5 fails SR check (roll 5 -> 10 < 20) so creature penetrates; CL 5 beats SR 12 (roll 15 -> 20 >= 12) so creature is hedged
    const srImpDnd = getDnD35EntityData(state, summonedEvilId);
    const stateWithHighSr = setDnD35EntityData(state, summonedEvilId, { ...srImpDnd, spellResistance: 20 });
    const srPenetrate = evaluateIncomingInteractionWards({
      state: stateWithHighSr,
      actingEntityId: summonedEvilId,
      wardedEntityId: clericId,
      actionKind: 'melee_contact',
      effectTags: ['melee', 'natural_weapon'],
      forcedSrRoll: 5
    });
    expect(srPenetrate.blocked).toBe(false);
    const stateWithLowSr = setDnD35EntityData(state, summonedEvilId, { ...srImpDnd, spellResistance: 12 });
    const srHeld = evaluateIncomingInteractionWards({
      state: stateWithLowSr,
      actingEntityId: summonedEvilId,
      wardedEntityId: clericId,
      actionKind: 'melee_contact',
      effectTags: ['melee', 'natural_weapon'],
      forcedSrRoll: 15
    });
    expect(srHeld.blocked).toBe(true);

    // Summoned evil creature wielding a manufactured weapon bypasses 'melee_contact' hedge
    const [sWpn, swordEntityId] = createEntity(state);
    let armedImpState = addComponent(sWpn, swordEntityId, {
      type: ComponentType.Item,
      itemId: 'longsword',
      instanceId: toItemInstanceId('m247_imp_sword')
    });
    const impEq = getComponent(armedImpState, summonedEvilId, ComponentType.Equipment) as EquipmentComponent;
    armedImpState = addComponent(armedImpState, summonedEvilId, {
      ...impEq,
      slots: impEq.slots.map((slot) =>
        slot.id === 'main_hand' || slot.slotType === 'main_hand' ? { ...slot, equippedItem: swordEntityId } : slot
      )
    });
    const prevArmedMsgCount = armedImpState.messages.length;
    const armedMelee = resolveDnD35eMeleeAttack(
      armedImpState,
      { type: IntentType.MeleeAttack, entityId: summonedEvilId, defenderId: clericId },
      { forcedAttackRoll: 20, skipActionBudgetCheck: true }
    );
    expect(armedMelee.state.messages.slice(prevArmedMsgCount).some((m) => m.text.includes('hedges out'))).toBe(false);
    expect(armedMelee.success).toBe(true);

    // Summoned good creature is NOT hedged by Protection from Evil
    const summonedGoodRes = spawnActor(
      state,
      makeDraft({ characterName: 'Summoned Angel', classId: 'fighter', alignment: 'LG' }),
      { x: 9, y: 10, faction: 'monster', level: 2, hp: 20, maxHp: 20 }
    );
    state = summonedGoodRes.state;
    const summonedGoodId = summonedGoodRes.id;
    state = addComponent(state, summonedGoodId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: goodAllyId,
      role: 'companion',
      tags: ['summon']
    });
    const prevMsgCount = state.messages.length;
    const goodMelee = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: summonedGoodId, defenderId: clericId },
      { forcedAttackRoll: 20, skipActionBudgetCheck: true }
    );
    expect(goodMelee.state.messages.slice(prevMsgCount).some((m) => m.text.includes('Protection from Evil'))).toBe(false);
    expect(goodMelee.success).toBe(true);

    // Warded cleric attacks summoned evil creature -> breakScope: 'ward_only' breaks ONLY the summon hedge,
    // preserving +2 AC/saves and mental-control suppression (PHB p. 266)
    const afterClericAttacks = breakWardsOnHostileAction(state, clericId, summonedEvilId);
    const protAfterBreak = (
      getComponent(afterClericAttacks, clericId, ComponentType.StatusEffects) as StatusEffectsComponent
    ).activeEffects.find((e) => e.effectId.includes('protection_from_evil'));
    expect(protAfterBreak).toBeDefined();
    expect(protAfterBreak?.brokenWardIds).toContain('prot_evil_summon_hedge');
    const impAfterBreak = evaluateIncomingInteractionWards({
      state: afterClericAttacks,
      actingEntityId: summonedEvilId,
      wardedEntityId: clericId,
      actionKind: 'melee_contact',
      effectTags: ['melee', 'natural_weapon']
    });
    expect(impAfterBreak.blocked).toBe(false);
    const evilDagAfterBreak = evaluateDnD35eEntityDAG(afterClericAttacks, clericId, {
      targetTags: ['alignment:evil', 'alignment:CE']
    })!;
    const goodDagAfterBreak = evaluateDnD35eEntityDAG(afterClericAttacks, clericId, {
      targetTags: ['alignment:good', 'alignment:LG']
    })!;
    expect(evilDagAfterBreak.dagResult.acBreakdown.fullAC - goodDagAfterBreak.dagResult.acBreakdown.fullAC).toBe(2);
    expect(resolveDnD35eCommandAuthorityProfile(afterClericAttacks, evilCasterId, clericId).unconditionalCompliance).toBe(
      false
    );

    // When Protection from Evil expires/is removed, dominated RESUMES
    const withoutProt = addComponent(state, clericId, {
      type: ComponentType.StatusEffects,
      activeEffects: statusAfter.activeEffects.filter((e) => !e.effectId.includes('protection_from_evil'))
    });
    const resumedStatus = getComponent(withoutProt, clericId, ComponentType.StatusEffects) as StatusEffectsComponent;
    const resumedSets = collectSuspendedStatusSets(resumedStatus.activeEffects);
    const resumedDom = resumedStatus.activeEffects.find((e) => e.effectId === 'spell:dominate_person')!;
    expect(isStatusEffectSuspended(resumedDom, undefined, resumedSets)).toBe(false);
    expect(resolveDnD35eCommandAuthorityProfile(withoutProt, evilCasterId, clericId).unconditionalCompliance).toBe(true);
  });

  it('2. Unified interactionWards govern sanctuary (save/area/harmless/break), shield vs magic_missile, antilife_shell, and caster-anchored repulsion', () => {
    let state = buildM247Arena();
    const wizardRes = spawnActor(
      state,
      makeDraft({ characterName: 'Ward Caster', classId: 'wizard', alignment: 'NG' }),
      { x: 10, y: 10, level: 9, isPlayer: true, hp: 60, maxHp: 60 }
    );
    state = wizardRes.state;
    const wizardId = wizardRes.id;

    const livingRes = spawnActor(
      state,
      makeDraft({
        characterName: 'Living Wizard Orc',
        classId: 'wizard',
        alignment: 'CE',
        baseAbilityScores: { str: 14, dex: 14, con: 14, int: 18, wis: 8, cha: 10 }
      }),
      { x: 13, y: 10, faction: 'monster', level: 5, hp: 30, maxHp: 30 }
    );
    state = livingRes.state;
    const livingId = livingRes.id;

    const undeadRes = spawnActor(
      state,
      makeDraft({ characterName: 'Skeleton', classId: 'fighter', alignment: 'NE' }),
      { x: 13, y: 11, faction: 'monster', level: 1, hp: 30, maxHp: 30 }
    );
    state = undeadRes.state;
    const undeadId = undeadRes.id;
    const uDnd = getDnD35EntityData(state, undeadId);
    state = setDnD35EntityData(state, undeadId, { ...uDnd, creatureType: 'undead' });

    const clericRes = spawnActor(
      state,
      makeDraft({ characterName: 'Sanctuary Cleric', classId: 'cleric', alignment: 'LG' }),
      { x: 10, y: 12, level: 11, hp: 60, maxHp: 60 }
    );
    state = clericRes.state;
    const clericId = clericRes.id;

    const allyHealerRes = spawnActor(
      state,
      makeDraft({ characterName: 'Ally Healer', classId: 'cleric', alignment: 'LG' }),
      { x: 10, y: 13, level: 5, hp: 40, maxHp: 40 }
    );
    state = allyHealerRes.state;
    const allyHealerId = allyHealerRes.id;

    // Shield blocks magic_missile while letting other spells (fireball) through
    const shRes = castFreeSpell(state, wizardId, { x: 10, y: 10 }, 'wizard', 'shield', { casterLevelOverride: 5 });
    expect(shRes.success).toBe(true);
    state = shRes.state;
    const wizHpBeforeMm = (getComponent(state, wizardId, ComponentType.Fighter) as FighterComponent).hp;
    const mmRes = castFreeSpell(state, livingId, { x: 10, y: 10 }, 'wizard', 'magic_missile', {
      casterLevelOverride: 5
    });
    expect(mmRes.state.messages.some((m) => m.text.includes('Shield blocks'))).toBe(true);
    expect((getComponent(mmRes.state, wizardId, ComponentType.Fighter) as FighterComponent).hp).toBe(wizHpBeforeMm);

    const fbMsgStart = state.messages.length;
    const fbOnShield = castFreeSpell(state, livingId, { x: 10, y: 10 }, 'wizard', 'fireball', {
      casterLevelOverride: 5
    });
    expect(fbOnShield.state.messages.slice(fbMsgStart).some((m) => m.text.includes('Shield blocks'))).toBe(false);

    // Sanctuary: failed Will save blocks attack, passed Will save allows attack,
    // area spells (fireball) & harmless ally spells (cure_light_wounds) bypass Sanctuary,
    // and attacking breaks Sanctuary completely (breakScope: 'entire_effect')
    const sancRes = castFreeSpell(state, clericId, { x: 10, y: 12 }, 'cleric', 'sanctuary', {
      casterLevelOverride: 11
    });
    expect(sancRes.success).toBe(true);
    state = sancRes.state;

    const failedSanc = evaluateIncomingInteractionWards({
      state,
      actingEntityId: livingId,
      wardedEntityId: clericId,
      actionKind: 'attack',
      effectTags: ['melee'],
      forcedSaveRoll: 1
    });
    expect(failedSanc.blocked).toBe(true);

    const passedSanc = evaluateIncomingInteractionWards({
      state,
      actingEntityId: livingId,
      wardedEntityId: clericId,
      actionKind: 'attack',
      effectTags: ['melee'],
      forcedSaveRoll: 20
    });
    expect(passedSanc.blocked).toBe(false);

    // Area spell (Fireball) bypasses Sanctuary completely (PHB p. 274)
    const fbSancMsgStart = state.messages.length;
    const fbOnSanc = castFreeSpell(state, livingId, { x: 10, y: 12 }, 'wizard', 'fireball', {
      casterLevelOverride: 5
    });
    expect(fbOnSanc.state.messages.slice(fbSancMsgStart).some((m) => m.text.includes('Sanctuary'))).toBe(false);

    // Harmless ally spell (Cure Light Wounds) bypasses Sanctuary completely
    const clwSancMsgStart = state.messages.length;
    const clwOnSanc = castFreeSpell(state, allyHealerId, { x: 10, y: 12 }, 'cleric', 'cure_light_wounds', {
      casterLevelOverride: 5
    });
    expect(clwOnSanc.state.messages.slice(clwSancMsgStart).some((m) => m.text.includes('Sanctuary'))).toBe(false);

    // Cleric attacks -> Sanctuary breaks completely (entire_effect)
    const afterSancBreak = breakWardsOnHostileAction(state, clericId, livingId);
    const clericStatusAfterBreak = getComponent(afterSancBreak, clericId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    expect(
      clericStatusAfterBreak?.activeEffects.some((e) => e.effectId.includes('sanctuary')) ?? false
    ).toBe(false);

    // Antilife Shell blocks living creature stepping into 10-ft radius, allows undead
    const shellClericRes = spawnActor(
      state,
      makeDraft({ characterName: 'Shell Cleric', classId: 'cleric', alignment: 'NG' }),
      { x: 10, y: 10, level: 11, hp: 60, maxHp: 60 }
    );
    state = shellClericRes.state;
    const shellClericId = shellClericRes.id;
    const alsRes = castFreeSpell(state, shellClericId, { x: 10, y: 10 }, 'cleric', 'antilife_shell', {
      casterLevelOverride: 11
    });
    expect(alsRes.success).toBe(true);
    state = alsRes.state;
    const livingMove = processMoveIntent(state, {
      type: IntentType.Move,
      entityId: livingId,
      dx: -1,
      dy: 0
    });
    expect(livingMove.success).toBe(false);
    const undeadMove = processMoveIntent(state, {
      type: IntentType.Move,
      entityId: undeadId,
      dx: -1,
      dy: 0
    });
    expect(undeadMove.success).toBe(true);

    // Repulsion spawns a caster-anchored field per SRD RAW
    const repRes = castFreeSpell(state, shellClericId, { x: 10, y: 10 }, 'cleric', 'repulsion', {
      casterLevelOverride: 13
    });
    expect(repRes.success).toBe(true);
    const repFields = repRes.state.entities
      .map((eid) => getComponent(repRes.state, eid, ComponentType.Field) as FieldComponent | undefined)
      .filter((f): f is FieldComponent => f !== undefined && f.spellId === 'repulsion');
    expect(repFields.length).toBeGreaterThan(0);
    expect(repFields[0]?.anchorEntityId).toBe(shellClericId);
  });

  it('3. Entropic Shield resists True Seeing/Blindsight on ranged & ranged touch; Foresight strips flat-footedness & respects AMF; Detect Tighmaevril detects substance', () => {
    let state = buildM247Arena();
    const druidRes = spawnActor(
      state,
      makeDraft({ characterName: 'Druid', classId: 'druid', alignment: 'NG' }),
      { x: 10, y: 10, level: 17, isPlayer: true, hp: 80, maxHp: 80 }
    );
    state = druidRes.state;
    const druidId = druidRes.id;

    const archerRes = spawnActor(
      state,
      makeDraft({ characterName: 'True-Seeing Archer', classId: 'wizard', alignment: 'NE' }),
      { x: 15, y: 10, faction: 'monster', level: 11, hp: 50, maxHp: 50 }
    );
    state = archerRes.state;
    const archerId = archerRes.id;

    state = castFreeSpell(state, druidId, { x: 10, y: 10 }, 'druid', 'entropic_shield', {
      casterLevelOverride: 5
    }).state;
    // Give attacker True Seeing + Blindsight — Entropic Shield is non-visual deflection and MUST NOT be negated
    state = castFreeSpell(state, archerId, { x: 15, y: 10 }, 'wizard', 'true_seeing', {
      casterLevelOverride: 11,
      isSpellLikeAbility: true
    }).state;
    const archerDnd = getDnD35EntityData(state, archerId);
    state = setDnD35EntityData(state, archerId, {
      ...archerDnd,
      senses: { ...(archerDnd.senses ?? {}), blindsightFt: 60 }
    });

    const targetEval = evaluateDnD35eEntityDAG(state, druidId)!;
    const archerEval = evaluateDnD35eEntityDAG(state, archerId)!;
    const rangedConc = resolveActorCombatConcealment({
      state,
      observerId: archerId,
      targetId: druidId,
      observerEval: archerEval,
      targetEval,
      attackEffectTags: ['ranged']
    });
    const rangedTouchConc = resolveActorCombatConcealment({
      state,
      observerId: archerId,
      targetId: druidId,
      observerEval: archerEval,
      targetEval,
      attackEffectTags: ['ranged', 'delivery:ranged_touch']
    });
    const meleeConc = resolveActorCombatConcealment({
      state,
      observerId: archerId,
      targetId: druidId,
      observerEval: archerEval,
      targetEval,
      attackEffectTags: ['melee']
    });
    expect(rangedConc.nonVisualMissChancePercent).toBe(20);
    expect(rangedTouchConc.nonVisualMissChancePercent).toBe(20);
    expect(meleeConc.nonVisualMissChancePercent).toBe(0);

    // True Strike grants orthogonal sight overrides
    const tsCast = castFreeSpell(state, archerId, { x: 15, y: 10 }, 'wizard', 'true_strike', {
      casterLevelOverride: 5
    });
    expect(tsCast.success).toBe(true);
    const tsEval = evaluateDnD35eEntityDAG(tsCast.state, archerId)!;
    expect(tsEval.ruleOverrides?.some((r) => r.ruleKey === 'negate_invisibility_concealment' && r.value === true)).toBe(
      true
    );
    expect(tsEval.ruleOverrides?.some((r) => r.ruleKey === 'pierce_magical_concealment' && r.value === true)).toBe(
      true
    );
    expect(tsEval.ruleOverrides?.some((r) => r.ruleKey === 'pierce_natural_concealment' && r.value === true)).toBe(
      true
    );

    // Foresight prevents onAmbushSurprise, strips pre-existing condition:flat_footed from selfTags, and is suppressed in AMF
    const druidDndPre = getDnD35EntityData(state, druidId);
    state = setDnD35EntityData(state, druidId, { ...druidDndPre, conditions: ['flat_footed'] });
    const fsCast = castFreeSpell(state, druidId, { x: 10, y: 10 }, 'druid', 'foresight', {
      casterLevelOverride: 17
    });
    expect(fsCast.success).toBe(true);
    state = fsCast.state;
    const fsDag = evaluateDnD35eEntityDAG(state, druidId)!;
    expect(isDnD35ActorImmuneToFlatFooted(fsDag)).toBe(true);
    expect(fsDag.selfTags).not.toContain('condition:flat_footed');

    // Inside Antimagic Field, spell-sourced Foresight is suppressed and flat_footed returns
    const amfState = placeAntimagicField(state, 10, 10, 10).state;
    const amfDag = evaluateDnD35eEntityDAG(amfState, druidId)!;
    expect(amfDag.selfTags).toContain('condition:flat_footed');

    const cleanDruidState = setDnD35EntityData(state, druidId, { ...getDnD35EntityData(state, druidId), conditions: [] });
    const ambushed = dnd35eRulesetContract.onAmbushSurprise!(cleanDruidState, [druidId]);
    const ambushedDag = evaluateDnD35eEntityDAG(ambushed, druidId)!;
    expect(ambushedDag.selfTags).not.toContain('condition:flat_footed');
    expect(ambushedDag.dndData.conditions).not.toContain('flat_footed');

    // Detect Tighmaevril wires substanceDetectionProfiles into executeAuraDetectionSweep
    const [sSub, oreId] = createEntity(state);
    let subState = addComponent(sSub, oreId, { type: ComponentType.Position, x: 12, y: 10 } satisfies PositionComponent);
    subState = addComponent(subState, oreId, {
      type: ComponentType.Tags,
      tags: ['substance:tighmaevril:5']
    } satisfies TagsComponent);
    const dtCast = castFreeSpell(subState, archerId, { x: 15, y: 10 }, 'wizard', 'detect_tighmaevril', {
      casterLevelOverride: 7
    });
    expect(dtCast.success).toBe(true);
    const sweep = executeAuraDetectionSweep(dtCast.state, archerId, { concentrationRound: 3, rangeFt: 60 });
    expect(
      sweep.substances.some((s) => s.substanceId === 'tighmaevril' && s.entityId === oreId && s.potencyLabel === 'moderate')
    ).toBe(true);

    // Ranged adapter exercises Sanctuary cleanly
    const rangedRes = resolveDnD35eRangedAttack(state, archerId, druidId, {
      distanceFt: 25,
      rangeIncrementFt: 100,
      weaponCategory: 'projectile',
      weaponDice: '1d8',
      forcedAttackRoll: 20
    });
    expect(rangedRes.state).toBeDefined();
  });

  it('4. Stoneskin depletes to 0 & bows to adamantine, Body Ward guards physical only & respects AMF, Shield Other splits cleanly, Aura of Evasion is breath-scoped', () => {
    let state = buildM247Arena();
    const clericRes = spawnActor(
      state,
      makeDraft({ characterName: 'Cleric', classId: 'cleric', alignment: 'LG' }),
      { x: 10, y: 10, level: 9, isPlayer: true, hp: 150, maxHp: 150 }
    );
    state = clericRes.state;
    const clericId = clericRes.id;

    const allyRes = spawnActor(
      state,
      makeDraft({ characterName: 'Ally', classId: 'fighter', alignment: 'LG' }),
      { x: 11, y: 10, level: 5, hp: 100, maxHp: 100 }
    );
    state = allyRes.state;
    const allyId = allyRes.id;

    // Stoneskin at CL 2 = DR 10/adamantine, max 20 absorbed (small cap so we verify full depletion to 0)
    const ssWizRes = spawnActor(
      state,
      makeDraft({ characterName: 'Abjurer', classId: 'wizard', alignment: 'LG' }),
      { x: 10, y: 11, level: 7, hp: 50, maxHp: 50 }
    );
    state = ssWizRes.state;
    const ssWizId = ssWizRes.id;
    const ssCast = castFreeSpell(state, ssWizId, { x: 10, y: 10 }, 'wizard', 'stoneskin', {
      casterLevelOverride: 2,
      isSpellLikeAbility: true
    });
    expect(ssCast.success).toBe(true);
    state = ssCast.state;
    const ssDr = getDnD35EntityData(state, clericId).temporaryDamageReductions?.find(
      (e) => e.remainingAbsorb !== undefined
    );
    expect(ssDr?.amount).toBe(10);
    expect(ssDr?.remainingAbsorb).toBe(20);

    // Adamantine hit bypasses Stoneskin completely without depleting remainingAbsorb
    state = addComponent(state, clericId, {
      type: ComponentType.Damage,
      instances: [{ amount: 12, sourceEntityId: allyId, tags: ['slashing', 'physical', 'melee', 'adamantine'] }]
    } satisfies DamageComponent);
    state = processDnD35eDamage(state);
    expect((getComponent(state, clericId, ComponentType.Fighter) as FighterComponent).hp).toBe(138);
    expect(
      getDnD35EntityData(state, clericId).temporaryDamageReductions?.find((e) => e.remainingAbsorb !== undefined)
        ?.remainingAbsorb
    ).toBe(20);

    // First non-adamantine hit of 12 absorbs 10 -> 2 HP lost, remainingAbsorb = 10
    state = addComponent(state, clericId, {
      type: ComponentType.Damage,
      instances: [{ amount: 12, sourceEntityId: allyId, tags: ['slashing', 'physical', 'melee'] }]
    } satisfies DamageComponent);
    state = processDnD35eDamage(state);
    expect((getComponent(state, clericId, ComponentType.Fighter) as FighterComponent).hp).toBe(136);
    expect(
      getDnD35EntityData(state, clericId).temporaryDamageReductions?.find((e) => e.remainingAbsorb !== undefined)
        ?.remainingAbsorb
    ).toBe(10);

    // Second non-adamantine hit of 15 absorbs remaining 10 -> 5 HP lost, pool depletes to 0 & entry expires
    state = addComponent(state, clericId, {
      type: ComponentType.Damage,
      instances: [{ amount: 15, sourceEntityId: allyId, tags: ['slashing', 'physical', 'melee'] }]
    } satisfies DamageComponent);
    state = processDnD35eDamage(state);
    expect((getComponent(state, clericId, ComponentType.Fighter) as FighterComponent).hp).toBe(131);
    expect(
      getDnD35EntityData(state, clericId).temporaryDamageReductions?.find((e) => e.remainingAbsorb !== undefined)
    ).toBeUndefined();

    // Ancient Wisdom grants DR 5/evil
    const awCast = castFreeSpell(state, clericId, { x: 11, y: 10 }, 'cleric', 'ancient_wisdom', {
      casterLevelOverride: 7
    });
    expect(awCast.success).toBe(true);
    state = awCast.state;
    const awDr = getDnD35EntityData(state, allyId).temporaryDamageReductions?.find((e) =>
      e.bypassTags.includes('evil')
    );
    expect(awDr?.amount).toBe(5);

    // Body Ward absorbs 5 pts of physical ability damage (str), does NOT absorb mental (wis), and is suppressed in AMF
    const bwCast = castFreeSpell(state, clericId, { x: 11, y: 10 }, 'cleric', 'body_ward', {
      casterLevelOverride: 5
    });
    expect(bwCast.success).toBe(true);
    state = bwCast.state;

    // Mental (wis) damage passes straight through untouched
    const wisLoss = applyDnD35eAbilityLossToActor(state, allyId, [{ ability: 'wis', kind: 'damage', amount: 4 }]);
    expect(wisLoss.applied[0]?.amount).toBe(4);
    state = wisLoss.state;

    // Inside AMF, Body Ward does NOT absorb physical damage
    const amfForBw = placeAntimagicField(state, 11, 10, 5);
    const amfStrLoss = applyDnD35eAbilityLossToActor(amfForBw.state, allyId, [
      { ability: 'str', kind: 'damage', amount: 3 }
    ]);
    expect(amfStrLoss.applied[0]?.amount).toBe(3);

    // Outside AMF, Body Ward absorbs 5 of 7 Str damage -> only 2 applied
    const strLoss = applyDnD35eAbilityLossToActor(state, allyId, [{ ability: 'str', kind: 'damage', amount: 7 }]);
    state = strLoss.state;
    expect(strLoss.applied[0]?.amount ?? 0).toBe(2);

    // Mutual Shield Other splits 50/50 without infinite recursion
    state = castFreeSpell(state, clericId, { x: 11, y: 10 }, 'cleric', 'shield_other', {
      casterLevelOverride: 5
    }).state;
    state = castFreeSpell(state, allyId, { x: 10, y: 10 }, 'cleric', 'shield_other', {
      casterLevelOverride: 5
    }).state;
    const clericBefore = (getComponent(state, clericId, ComponentType.Fighter) as FighterComponent).hp;
    const allyBefore = (getComponent(state, allyId, ComponentType.Fighter) as FighterComponent).hp;
    state = addComponent(state, allyId, {
      type: ComponentType.Damage,
      instances: [{ amount: 20, sourceEntityId: allyId, tags: ['fire'] }]
    });
    state = processDnD35eDamage(state);
    const clericAfter = (getComponent(state, clericId, ComponentType.Fighter) as FighterComponent).hp;
    const allyAfter = (getComponent(state, allyId, ComponentType.Fighter) as FighterComponent).hp;
    expect(allyBefore - allyAfter).toBe(10);
    expect(clericBefore - clericAfter).toBe(10);

    // Aura of Evasion grants Evasion vs breath_weapon only
    const aoeCast = castFreeSpell(state, clericId, { x: 11, y: 10 }, 'cleric', 'aura_of_evasion', {
      casterLevelOverride: 9,
      isSpellLikeAbility: true
    });
    expect(aoeCast.success).toBe(true);
    state = aoeCast.state;
    const breathSave = resolveActorSavingThrow({
      state,
      entityId: allyId,
      saveType: 'ref',
      saveModifier: 20,
      dc: 15,
      saveEffect: 'half',
      effectTags: ['breath_weapon'],
      forcedNaturalRoll: 15
    });
    const fireballSave = resolveActorSavingThrow({
      state,
      entityId: allyId,
      saveType: 'ref',
      saveModifier: 20,
      dc: 15,
      saveEffect: 'half',
      effectTags: ['spell', 'fire'],
      forcedNaturalRoll: 15
    });
    expect(breathSave.damageMultiplier).toBe(0);
    expect(fireballSave.damageMultiplier).toBe(0.5);
  });

  it('5. Mind Blank blocks live spells, Nondetection scales 15+CL self vs 11+CL other, Break Enchantment lifts undispellable curse, and divination queries emit events', () => {
    let state = buildM247Arena();
    const wizardRes = spawnActor(
      state,
      makeDraft({ characterName: 'Archmage', classId: 'wizard', alignment: 'NG' }),
      { x: 10, y: 10, level: 15, isPlayer: true, hp: 60, maxHp: 60 }
    );
    state = wizardRes.state;
    const wizardId = wizardRes.id;

    const allyRes = spawnActor(
      state,
      makeDraft({ characterName: 'Warded Ally', classId: 'fighter', alignment: 'NG' }),
      { x: 11, y: 10, level: 5, hp: 50, maxHp: 50 }
    );
    state = allyRes.state;
    const allyId = allyRes.id;

    const enemyDivinerRes = spawnActor(
      state,
      makeDraft({ characterName: 'Enemy Diviner', classId: 'wizard', alignment: 'NE' }),
      { x: 13, y: 10, faction: 'monster', level: 5, hp: 40, maxHp: 40 }
    );
    state = enemyDivinerRes.state;
    const enemyDivinerId = enemyDivinerRes.id;

    // Nondetection: self-cast DC = 15 + CL (25 at CL 10), other-cast DC = 11 + CL (21 at CL 10)
    const ndSelf = castFreeSpell(state, wizardId, { x: 10, y: 10 }, 'wizard', 'nondetection', {
      casterLevelOverride: 10,
      isSpellLikeAbility: true
    });
    expect(ndSelf.success).toBe(true);
    const selfWardDc = evaluateDnD35eEntityDAG(ndSelf.state, wizardId)!.statModifiers.find(
      (m) => m.targetStat === DND35E_STAT_TARGET.DivinationWardDc
    )?.value;
    expect(selfWardDc).toBe(25);

    const ndOther = castFreeSpell(state, wizardId, { x: 11, y: 10 }, 'wizard', 'nondetection', {
      casterLevelOverride: 10,
      isSpellLikeAbility: true
    });
    expect(ndOther.success).toBe(true);
    const otherWardDc = evaluateDnD35eEntityDAG(ndOther.state, allyId)!.statModifiers.find(
      (m) => m.targetStat === DND35E_STAT_TARGET.DivinationWardDc
    )?.value;
    expect(otherWardDc).toBe(21);

    // Adjacent CL 1 caster casting targeted divination (guidance) against Nondetection CL 15 -> DC 30
    // (max roll 20 + 1 = 21 < 30, proving nat-20 does NOT auto-succeed on CL checks)
    const ndHigh = castFreeSpell(state, wizardId, { x: 10, y: 10 }, 'wizard', 'nondetection', {
      casterLevelOverride: 15,
      isSpellLikeAbility: true
    }).state;
    const foilCast = castFreeSpell(ndHigh, allyId, { x: 10, y: 10 }, 'cleric', 'guidance', {
      casterLevelOverride: 1,
      isSpellLikeAbility: true
    });
    expect(foilCast.state.messages.some((m) => m.text.includes('ward foils'))).toBe(true);

    // Protection from Spells scopes +8 resistance saves to spell/sla
    const pfsCast = castFreeSpell(state, wizardId, { x: 10, y: 10 }, 'wizard', 'protection_from_spells', {
      casterLevelOverride: 15,
      isSpellLikeAbility: true
    });
    expect(pfsCast.success).toBe(true);
    state = pfsCast.state;
    const spellSaveDag = evaluateDnD35eEntityDAG(state, wizardId, { effectTags: ['spell'] })!;
    const mundaneSaveDag = evaluateDnD35eEntityDAG(state, wizardId, { effectTags: ['poison', 'mundane'] })!;
    expect(spellSaveDag.dagResult.saves.will - mundaneSaveDag.dagResult.saves.will).toBe(8);

    // Mind Blank grants divination & mind_affecting immunity AND blocks live charm_person
    state = castFreeSpell(state, wizardId, { x: 10, y: 10 }, 'wizard', 'mind_blank', {
      casterLevelOverride: 15
    }).state;
    const mbDag = evaluateDnD35eEntityDAG(state, wizardId)!;
    expect(mbDag.dndData.immunities).toContain('divination');
    expect(mbDag.dndData.immunities).toContain('mind_affecting');
    const charmStart = state.messages.length;
    const charmOnMb = castFreeSpell(state, enemyDivinerId, { x: 10, y: 10 }, 'wizard', 'charm_person', {
      casterLevelOverride: 5
    });
    expect(charmOnMb.state.messages.slice(charmStart).some((m) => m.text.includes('immune to Charm Person'))).toBe(true);

    // Bestow Curse resists dispel_magic (effect:undispellable) and IS lifted by break_enchantment (ignoresUndispellable)
    const cursedState = addComponent(state, allyId, {
      type: ComponentType.StatusEffects,
      activeEffects: [
        {
          effectId: 'spell:bestow_curse',
          duration: 100,
          isPermanent: true,
          casterLevel: 5,
          sourcePath: 'spell:bestow_curse:m247_test',
          displayName: 'Bestow Curse',
          grantedTags: ['bestow_curse_active', 'curse:undispellable', 'effect:undispellable'],
          polarity: 'debuff'
        }
      ]
    } satisfies StatusEffectsComponent);
    const afterDispel = castFreeSpell(cursedState, wizardId, { x: 11, y: 10 }, 'wizard', 'dispel_magic', {
      casterLevelOverride: 20
    }).state;
    expect(
      (getComponent(afterDispel, allyId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined)
        ?.activeEffects.some((e) => e.effectId === 'spell:bestow_curse')
    ).toBe(true);
    const afterBreakEnch = castFreeSpell(afterDispel, wizardId, { x: 11, y: 10 }, 'wizard', 'break_enchantment', {
      casterLevelOverride: 20
    }).state;
    expect(
      (getComponent(afterBreakEnch, allyId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined)
        ?.activeEffects.some((e) => e.effectId === 'spell:bestow_curse') ?? false
    ).toBe(false);

    // Add unidentified item & hidden trap within 60 ft
    const [afterItem, itemEntityId] = createEntity(state);
    state = addComponent(afterItem, itemEntityId, {
      type: ComponentType.Item,
      itemId: 'longsword_plus_1',
      instanceId: toItemInstanceId('m247_unid_sword')
    });
    const inv = getComponent(state, wizardId, ComponentType.Inventory) as InventoryComponent | undefined;
    state = addComponent(state, wizardId, {
      type: ComponentType.Inventory,
      items: [...(inv?.items ?? []), itemEntityId],
      baseCapacity: inv?.baseCapacity ?? 30
    });

    const [afterTrap, trapId] = createEntity(state);
    state = addComponent(afterTrap, trapId, {
      type: ComponentType.Position,
      x: 12,
      y: 10
    } satisfies PositionComponent);
    state = addComponent(state, trapId, {
      type: ComponentType.Trap,
      trapType: 'spike',
      damage: 10,
      triggered: false,
      detected: false
    } satisfies TrapComponent);

    // Identify reveals carried item & emits InformationQueried
    const idCast = castFreeSpell(state, wizardId, { x: 10, y: 10 }, 'wizard', 'identify', {
      casterLevelOverride: 5
    });
    expect(idCast.success).toBe(true);
    state = idCast.state;
    expect(state.identifiedItems.has('longsword_plus_1')).toBe(true);
    expect(state.events.some((e) => e.type === GameEventType.InformationQueried && e.queryKind === 'identify_items')).toBe(
      true
    );

    // Detect Secret Doors detects hidden trap within 60 ft & persists memory
    const dsdCast = castFreeSpell(state, wizardId, { x: 10, y: 10 }, 'wizard', 'detect_secret_doors', {
      casterLevelOverride: 5
    });
    expect(dsdCast.success).toBe(true);
    state = dsdCast.state;
    expect((getComponent(state, trapId, ComponentType.Trap) as TrapComponent).detected).toBe(true);

    // Legend Lore (creature_lore -> onInformationQuery) & Detect Thoughts (surface_thoughts) emit InformationQueried
    const llCast = castFreeSpell(state, wizardId, { x: 13, y: 10 }, 'wizard', 'legend_lore', {
      casterLevelOverride: 11,
      isSpellLikeAbility: true
    });
    expect(llCast.success).toBe(true);
    state = llCast.state;
    expect(state.events.some((e) => e.type === GameEventType.InformationQueried && e.queryKind === 'creature_lore')).toBe(
      true
    );

    const dtCast = castFreeSpell(state, wizardId, { x: 10, y: 10 }, 'wizard', 'detect_thoughts', {
      casterLevelOverride: 7
    });
    expect(dtCast.success).toBe(true);
    state = dtCast.state;
    expect(
      state.events.some((e) => e.type === GameEventType.InformationQueried && e.queryKind === 'surface_thoughts')
    ).toBe(true);

    const mem = getComponent(state, wizardId, ComponentType.Memory) as MemoryComponent | undefined;
    expect(Object.keys(mem?.knowledge ?? {}).some((k) => k.startsWith('divination:detect_hidden:detect_secret_doors'))).toBe(
      true
    );
    expect(Object.keys(mem?.knowledge ?? {}).some((k) => k.startsWith('divination:creature_lore:legend_lore'))).toBe(true);
  });

  it('6. 8th-level alignment auras align SRD mental-control tags, M236 handoffs hold, and zero M247 content parity findings', () => {
    const state = buildM247Arena();
    const sys = getDnD35SystemContent(state.campaign)!;
    expect(sys.domains['knowledge']?.domainSpells['5']).toBe('true_seeing');
    expect(sys.domains['evil']?.domainSpells['8']).toBe('unholy_aura');
    expect(sys.templates['half_fiend']?.slaUnlocksByHd?.['13']?.[0]?.spellId).toBe('unholy_aura');
    expect(sys.templates['half_fiend']?.slaUnlocksByHd?.['13']?.[0]?.usesPerDay).toBe(3);

    for (const auraId of ['holy_aura', 'unholy_aura', 'cloak_of_chaos', 'shield_of_law'] as const) {
      const sp = sys.spells[auraId];
      expect(sp).toBeDefined();
      const unit = sp?.effectUnits.find((u) => u.type === 'stat_bundle');
      expect(unit?.type).toBe('stat_bundle');
      if (unit?.type === 'stat_bundle') {
        expect(unit.effectBundle.grantedTags).toContain('suspend_status_tag:effect:mental_control');
        expect(unit.effectBundle.grantedTags).toContain('suspend_status_tag:effect:possession');
      }
    }

    const root = resolve('.');
    const idx = buildSrcConsumerIndex(root);
    const scan = scanDnD35eRuleset(root, idx);
    const m247Findings = scan.findings.filter((f) => f.milestone === 'M247');
    expect(m247Findings).toEqual([]);
  });
});
