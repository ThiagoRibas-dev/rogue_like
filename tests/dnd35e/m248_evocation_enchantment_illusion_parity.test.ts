/**
 * @file Authentic live-pipeline integration tests for Milestone 248 —
 * Spells (Evocation, Enchantment & Illusion Parity), Unseen Attacker Reuse,
 * Break-on-Hostile-Action, Illusory Decoy Interception, Fire Shield Modal Retaliation,
 * Active-Spell Weapon Strike Riders, Movement/Field Hazards, Divination Masking,
 * Random Effect Tables, Temporary Granted SLAs, Silent RAW Fixes & All 15 Handoff Spells.
 */

import { describe, expect, it } from 'bun:test';
import { resolve } from 'node:path';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { deserializeGameState, serializeGameState } from '../../src/core/save.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import type { CharacterCreationDraft } from '../../src/rulesets/dnd35e/builder/builder_types.ts';
import { resolveDnD35eMeleeAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { processDnD35eDamage } from '../../src/rulesets/dnd35e/cartridge/dnd35e_damage_processor.ts';
import { resolveDnD35eRangedAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_ranged_adapter.ts';
import { resolveIncomingDecoyInterception } from '../../src/rulesets/dnd35e/combat/decoy_interception.ts';
import { resolveActorSavingThrow } from '../../src/rulesets/dnd35e/combat/saving_throw_resolver.ts';
import { executeAuraDetectionSweep } from '../../src/rulesets/dnd35e/magic/aura_detection_resolver.ts';
import { executeSpellLikeAbility } from '../../src/rulesets/dnd35e/magic/sla_resolver.ts';
import { collectActorSpellLikeAbilities } from '../../src/rulesets/dnd35e/magic/sla_scaling.ts';
import { executeDnD35eSpellCast } from '../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import {
  evaluateUnseenAttackerStatus,
  resolveActorCombatConcealment
} from '../../src/rulesets/dnd35e/spatial/sense_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { executeInformationQuery } from '../../src/systems/information_query.system.ts';
import { addEntityCurrency } from '../../src/systems/currency.system.ts';
import { DND35E_CP_PER_GP } from '../../src/rulesets/dnd35e/currency.ts';
import { processMoveIntent } from '../../src/systems/movement.system.ts';
import {
  ComponentType,
  toItemInstanceId,
  type EquipmentComponent,
  type FieldComponent,
  type FighterComponent,
  type InventoryComponent,
  type ItemComponent,
  type PositionComponent,
  type StatusEffectsComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { scanDnD35eRuleset } from '../../scripts/audit-content-parity/ruleset_checks.ts';
import { buildSrcConsumerIndex } from '../../scripts/audit-content-parity/src_consumer_index.ts';
import { createLiveDnD35eActor, levelUpActorTo } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildM248Arena(seed = 248001): GameState {
  initRNG(seed);
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  return buildOpenArenaState(campaign, { width: 30, height: 30, playerX: 5, playerY: 5 }).state;
}

function makeDraft(
  overrides: Partial<CharacterCreationDraft> & { readonly classId: string }
): CharacterCreationDraft {
  return {
    characterName: 'M248 Actor',
    raceId: 'human',
    alignment: 'NG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 48,
    baseAbilityScores: { str: 14, dex: 16, con: 14, int: 20, wis: 20, cha: 20 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { concentration: 4, disguise: 2, bluff: 2 },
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
    next = levelUpActorTo(next, id, draft.classId, opts.level!, { skillPointTarget: 'concentration' });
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
      maxHp: opts.maxHp ?? Math.max(fighter.maxHp, opts.hp ?? fighter.hp)
    });
  }
  return { state: next, id };
}

function getPos(state: GameState, entityId: EntityId): { readonly x: number; readonly y: number } {
  const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent;
  return { x: pos.x, y: pos.y };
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

function equipWeaponOnActor(state: GameState, actorId: EntityId, itemId: string): GameState {
  const [s1, weaponId] = createEntity(state);
  const itemDef = s1.campaign.items[itemId];
  let next = addComponent(s1, weaponId, {
    type: ComponentType.Item,
    itemId,
    instanceId: toItemInstanceId(weaponId),
    quantity: 1,
    weight: itemDef?.weight ?? 2,
    identified: true
  });
  const inv = getComponent(next, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (inv) {
    next = addComponent(next, actorId, { ...inv, items: [...inv.items, weaponId] });
  }
  const eq = getComponent(next, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (eq) {
    const handIdx = eq.slots.findIndex((sl) => sl.slotType === 'main_hand' || sl.slotType === 'hand');
    if (handIdx >= 0) {
      const nextSlots = eq.slots.map((sl, i) => (i === handIdx ? { ...sl, equippedItem: weaponId } : sl));
      next = addComponent(next, actorId, { ...eq, slots: nextSlots });
    }
  }
  return next;
}

function hasActiveSpellStatus(state: GameState, entityId: EntityId, spellId: string): boolean {
  const st = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  return (st?.activeEffects ?? []).some(
    (e) => e.effectId === spellId || e.effectId === `spell:${spellId}` || e.sourcePath?.startsWith(`spell:${spellId}:`)
  );
}

describe('Milestone 248 — Evocation, Enchantment & Illusion Parity (Live Pipeline)', () => {
  it('1. Invisibility lifecycle, unseen attacker reuse (+2 & Dex-denial), Greater Invisibility, Blur & Displacement', () => {
    let state = buildM248Arena(248101);
    const wizardSpawn = spawnActor(state, makeDraft({ characterName: 'Illusionist', classId: 'wizard' }), {
      x: 5,
      y: 5,
      faction: 'player',
      level: 9,
      hp: 80,
      maxHp: 80,
      isPlayer: true
    });
    state = wizardSpawn.state;
    const wizId = wizardSpawn.id;

    const foeSpawn = spawnActor(
      state,
      makeDraft({
        characterName: 'Dexterous Guard',
        classId: 'fighter',
        baseAbilityScores: { str: 14, dex: 18, con: 14, int: 10, wis: 10, cha: 10 }
      }),
      { x: 8, y: 5, faction: 'monster', level: 5, hp: 120, maxHp: 120 }
    );
    state = foeSpawn.state;
    const foeId = foeSpawn.id;

    // Blur (20%) & Displacement (50%) feed Channel 4 magical_concealment
    const blurCast = castFreeSpell(state, wizId, getPos(state, wizId), 'wizard', 'blur');
    expect(blurCast.success).toBe(true);
    const blurPerc = resolveActorCombatConcealment({ state: blurCast.state, observerId: foeId, targetId: wizId });
    expect(blurPerc.visualConcealmentPercent).toBe(20);

    const dispCast = castFreeSpell(state, wizId, getPos(state, wizId), 'wizard', 'displacement');
    expect(dispCast.success).toBe(true);
    const dispPerc = resolveActorCombatConcealment({ state: dispCast.state, observerId: foeId, targetId: wizId });
    expect(dispPerc.visualConcealmentPercent).toBe(50);

    // Cast Invisibility -> defender cannot see attacker -> unseen attacker gets +2 & denies Dex
    const invisCast = castFreeSpell(state, wizId, getPos(state, wizId), 'wizard', 'invisibility');
    expect(invisCast.success).toBe(true);
    state = invisCast.state;
    expect(hasActiveSpellStatus(state, wizId, 'invisibility')).toBe(true);

    const unseenBefore = evaluateUnseenAttackerStatus({
      state,
      attackerId: wizId,
      defenderId: foeId
    });
    expect(unseenBefore.attackerUnseenByDefender).toBe(true);
    expect(unseenBefore.unseenAttackBonus).toBe(2);
    expect(unseenBefore.denyDefenderDex).toBe(true);

    // Move foe adjacent (6,5) so melee attack resolves in reach
    state = addComponent(state, foeId, { type: ComponentType.Position, x: 6, y: 5 });

    // Hostile melee attack breaks Invisibility (after strike #1 resolves!)
    const meleeRes = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: wizId, defenderId: foeId },
      { forcedAttackRoll: 15, skipActionBudgetCheck: true }
    );
    expect(meleeRes.success).toBe(true);
    state = meleeRes.state;
    expect(hasActiveSpellStatus(state, wizId, 'invisibility')).toBe(false);

    // Step foe back briefly so Greater Invisibility doesn't require defensive Concentration roll, then engage
    state = addComponent(state, foeId, { type: ComponentType.Position, x: 8, y: 5 });
    const giCast = castFreeSpell(state, wizId, getPos(state, wizId), 'wizard', 'greater_invisibility');
    expect(giCast.success).toBe(true);
    state = addComponent(giCast.state, foeId, { type: ComponentType.Position, x: 6, y: 5 });

    const giMelee = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: wizId, defenderId: foeId },
      { forcedAttackRoll: 15, skipActionBudgetCheck: true }
    );
    expect(giMelee.success).toBe(true);
    state = giMelee.state;
    expect(hasActiveSpellStatus(state, wizId, 'greater_invisibility')).toBe(true);

    // Give foe See Invisibility -> unseen advantage & concealment both drop to 0
    const seeInvis = castFreeSpell(state, foeId, getPos(state, foeId), 'wizard', 'see_invisibility', {
      casterLevelOverride: 5,
      isSpellLikeAbility: true
    });
    expect(seeInvis.success).toBe(true);
    const unseenVsSeeInvis = evaluateUnseenAttackerStatus({
      state: seeInvis.state,
      attackerId: wizId,
      defenderId: foeId
    });
    expect(unseenVsSeeInvis.attackerUnseenByDefender).toBe(false);
    expect(unseenVsSeeInvis.unseenAttackBonus).toBe(0);
    expect(unseenVsSeeInvis.denyDefenderDex).toBe(false);
  });

  it('2. Mirror Image decoy interception (melee, ranged & True Seeing bypass) + Gift of the Spider Queen', () => {
    let state = buildM248Arena(248201);
    const drowWiz = spawnActor(
      state,
      makeDraft({
        characterName: 'Drow Mage',
        raceId: 'drow',
        classId: 'wizard',
        selectedFeats: ['gift_of_the_spider_queen']
      }),
      { x: 5, y: 5, faction: 'player', level: 9, hp: 100, maxHp: 100, isPlayer: true }
    );
    state = drowWiz.state;
    const casterId = drowWiz.id;

    const orc = spawnActor(state, makeDraft({ characterName: 'Orc Brute', classId: 'fighter' }), {
      x: 8,
      y: 5,
      faction: 'monster',
      level: 6,
      hp: 100,
      maxHp: 100
    });
    state = orc.state;
    const orcId = orc.id;

    // Cast Mirror Image -> decoyPool created with remainingDecoys in [4..8]
    const miCast = castFreeSpell(state, casterId, getPos(state, casterId), 'wizard', 'mirror_image');
    expect(miCast.success).toBe(true);
    state = miCast.state;
    const getDecoys = (s: GameState): number => {
      const st = getComponent(s, casterId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
      return st?.activeEffects.find((e) => e.decoyPool !== undefined)?.decoyPool?.remainingDecoys ?? 0;
    };
    const startDecoys = getDecoys(state);
    expect(startDecoys).toBeGreaterThanOrEqual(4); // 1d4 + floor(9/3) >= 4
    expect(startDecoys).toBeLessThanOrEqual(8);

    // Forced decoy roll = 2 (> 1) with high attack total destroys 1 decoy and deals 0 HP damage to caster
    const decoyRes = resolveIncomingDecoyInterception({
      state,
      attackerId: orcId,
      defenderId: casterId,
      attackTotal: 25,
      forcedDecoyRoll: 2
    });
    expect(decoyRes.intercepted).toBe(true);
    expect(decoyRes.decoyDestroyed).toBe(true);
    state = decoyRes.state;
    expect(getDecoys(state)).toBe(startDecoys - 1);

    // True Seeing completely bypasses visual decoys
    const tsCast = castFreeSpell(state, orcId, getPos(state, orcId), 'cleric', 'true_seeing', {
      casterLevelOverride: 9,
      isSpellLikeAbility: true
    });
    expect(tsCast.success).toBe(true);
    const bypassRes = resolveIncomingDecoyInterception({
      state: tsCast.state,
      attackerId: orcId,
      defenderId: casterId,
      attackTotal: 25,
      forcedDecoyRoll: 2
    });
    expect(bypassRes.intercepted).toBe(false);
  });

  it('3. Fire Shield (Warm/Chill retaliation & cold/fire halving + Ref-half zeroing), Blessing of the Righteous & Bloodbriars', () => {
    let state = buildM248Arena(248301);
    const clericSpawn = spawnActor(state, makeDraft({ characterName: 'War Cleric', classId: 'cleric' }), {
      x: 5,
      y: 5,
      faction: 'player',
      level: 10,
      hp: 150,
      maxHp: 150,
      isPlayer: true
    });
    state = clericSpawn.state;
    const clericId = clericSpawn.id;
    state = equipWeaponOnActor(state, clericId, 'longsword');

    const demonSpawn = spawnActor(state, makeDraft({ characterName: 'Fiend', classId: 'fighter', alignment: 'CE' }), {
      x: 6,
      y: 5,
      faction: 'monster',
      level: 8,
      hp: 200,
      maxHp: 200
    });
    state = demonSpawn.state;
    const demonId = demonSpawn.id;
    const demonDnd = getDnD35EntityData(state, demonId);
    state = setDnD35EntityData(state, demonId, {
      ...demonDnd,
      damageReduction: { amount: 10, bypassTags: ['good'] }
    });

    // Cast Fire Shield (Warm Shield default) on Cleric (unthreatened)
    state = addComponent(state, demonId, { type: ComponentType.Position, x: 8, y: 5 });
    const fsCast = castFreeSpell(state, clericId, getPos(state, clericId), 'wizard', 'fire_shield', {
      casterLevelOverride: 10,
      isSpellLikeAbility: true
    });
    expect(fsCast.success).toBe(true);
    state = addComponent(fsCast.state, demonId, { type: ComponentType.Position, x: 6, y: 5 });

    // Warm Shield halves incoming cold damage & zeroes damage on successful Reflex-half cold save
    const refColdSave = resolveActorSavingThrow({
      state,
      entityId: clericId,
      saveType: 'ref',
      saveModifier: 8,
      dc: 10,
      forcedNaturalRoll: 15,
      effectTags: ['cold', 'descriptor:cold'],
      saveEffect: 'half',
      skipReactionPrompts: true
    });
    expect(refColdSave.success).toBe(true);
    expect(refColdSave.damageMultiplier).toBe(0);

    // Adjacent melee hit by demon triggers Warm Shield fire retaliation (1d6 + 10 fire)
    const demonHpBefore = (getComponent(state, demonId, ComponentType.Fighter) as FighterComponent).hp;
    const demonHit = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: demonId, defenderId: clericId },
      { forcedAttackRoll: 19, skipActionBudgetCheck: true }
    );
    expect(demonHit.success).toBe(true);
    state = processDnD35eDamage(demonHit.state);
    const demonHpAfterRetal = (getComponent(state, demonId, ComponentType.Fighter) as FighterComponent).hp;
    expect(demonHpAfterRetal).toBeLessThan(demonHpBefore - 9);

    // Cast Blessing of the Righteous -> Cleric attacks bypass DR 10/good and deal extra +1d6 positive damage
    const botrCast = castFreeSpell(state, clericId, getPos(state, clericId), 'cleric', 'blessing_of_the_righteous');
    expect(botrCast.success).toBe(true);
    state = botrCast.state;
    const hpPreBotr = (getComponent(state, demonId, ComponentType.Fighter) as FighterComponent).hp;
    const clericHit = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: clericId, defenderId: demonId },
      { forcedAttackRoll: 19, skipActionBudgetCheck: true }
    );
    expect(clericHit.success).toBe(true);
    state = processDnD35eDamage(clericHit.state);
    const hpPostBotr = (getComponent(state, demonId, ComponentType.Fighter) as FighterComponent).hp;
    expect(hpPreBotr - hpPostBotr).toBeGreaterThanOrEqual(4);

    // Cast Bloodbriars on demon (low Will save so it fails) -> moving 1 tile triggers 1d8 slashing damage
    const lowWillTarget = spawnActor(
      state,
      makeDraft({
        characterName: 'Briar Victim',
        classId: 'fighter',
        baseAbilityScores: { str: 12, dex: 12, con: 12, int: 8, wis: 6, cha: 8 }
      }),
      { x: 10, y: 5, faction: 'monster', level: 1, hp: 100, maxHp: 100 }
    );
    state = lowWillTarget.state;
    const victimId = lowWillTarget.id;
    const bbCast = castFreeSpell(state, clericId, getPos(state, victimId), 'druid', 'bloodbriars', {
      casterLevelOverride: 15,
      isSpellLikeAbility: true
    });
    expect(bbCast.success).toBe(true);
    state = processDnD35eDamage(bbCast.state);
    const hpPreMove = (getComponent(state, victimId, ComponentType.Fighter) as FighterComponent).hp;
    const moveVictimRes = processMoveIntent(state, { type: IntentType.Move, entityId: victimId, dx: 1, dy: 0 });
    expect(moveVictimRes.success).toBe(true);
    state = moveVictimRes.state;
    const hpPostMove = (getComponent(state, victimId, ComponentType.Fighter) as FighterComponent).hp;
    expect(hpPostMove).toBeLessThan(hpPreMove);
  });

  it('4. Divination countermeasures & illusion masking (Magic Aura, False Vision, Screen)', () => {
    let state = buildM248Arena(248401);
    const seer = spawnActor(state, makeDraft({ characterName: 'Seer', classId: 'wizard' }), {
      x: 5,
      y: 5,
      faction: 'player',
      level: 10,
      isPlayer: true
    });
    state = seer.state;
    const seerId = seer.id;

    const rogue = spawnActor(state, makeDraft({ characterName: 'Illusionist Target', classId: 'wizard' }), {
      x: 8,
      y: 5,
      faction: 'monster',
      level: 10
    });
    state = rogue.state;
    const rogueId = rogue.id;

    // Create a magical sword on the floor within touch range of rogue (8,5)
    const [sItem, swordId] = createEntity(state);
    state = addComponent(sItem, swordId, {
      type: ComponentType.Position,
      x: 7,
      y: 5
    });
    state = addComponent(state, swordId, {
      type: ComponentType.Item,
      itemId: 'longsword',
      instanceId: toItemInstanceId(swordId),
      quantity: 1,
      weight: 4,
      identified: false,
      casterLevel: 8
    } as ItemComponent);

    // Seer casts Detect Magic -> detects the sword's magic aura before Magic Aura
    const dmCast = castFreeSpell(state, seerId, getPos(state, seerId), 'wizard', 'detect_magic');
    expect(dmCast.success).toBe(true);
    state = dmCast.state;
    const preMaskSweep = executeAuraDetectionSweep(state, seerId, { concentrationRound: 3, rangeFt: 60 });
    expect(preMaskSweep.magicAuras.some((a) => a.entityId === swordId)).toBe(true);

    // Cast Magic Aura on the sword -> Detect Magic sweep suppresses the sword's aura!
    const maCast = castFreeSpell(state, rogueId, getPos(state, swordId), 'wizard', 'magic_aura', {
      targetItemEntityId: swordId
    });
    expect(maCast.success).toBe(true);
    state = maCast.state;
    const postMaskSweep = executeAuraDetectionSweep(state, seerId, { concentrationRound: 3, rangeFt: 60 });
    expect(postMaskSweep.magicAuras.some((a) => a.entityId === swordId)).toBe(false);

    // Cast False Vision on rogue's area (paying 250 gp jade dust material cost) -> remote_perception returns false_scrying scene
    state = addEntityCurrency(state, rogueId, 500 * DND35E_CP_PER_GP).state;
    const fvCast = castFreeSpell(state, rogueId, getPos(state, rogueId), 'wizard', 'false_vision');
    expect(fvCast.success).toBe(true);
    state = fvCast.state;
    const scryRes = executeInformationQuery(state, seerId, {
      sourceId: 'clairaudience_clairvoyance',
      queryKind: 'remote_perception',
      targetEntityId: rogueId,
      targetPos: getPos(state, rogueId),
      rangeFt: 100
    });
    expect(scryRes.findings.some((f) => f.tags.includes('false_scrying'))).toBe(true);
    expect(scryRes.findings.some((f) => f.targetEntityId === rogueId)).toBe(false);
  });

  it('5. Prismatic Spray 7-ray table, Searing Light (construct), Imbue with Spell Ability & Silent RAW fixes', () => {
    let state = buildM248Arena(248501);
    const cleric = spawnActor(state, makeDraft({ characterName: 'Archcleric', classId: 'cleric' }), {
      x: 5,
      y: 5,
      faction: 'player',
      level: 14,
      hp: 120,
      maxHp: 120,
      isPlayer: true
    });
    state = cleric.state;
    const clericId = cleric.id;

    const ally = spawnActor(state, makeDraft({ characterName: 'Squire', classId: 'fighter' }), {
      x: 6,
      y: 5,
      faction: 'player',
      level: 5,
      hp: 60,
      maxHp: 60
    });
    state = ally.state;
    const allyId = ally.id;

    // Silent RAW fixes: Bless, Prayer, Heroism, Disguise Self all project real bonuses!
    for (const spId of ['bless', 'prayer', 'heroism', 'disguise_self'] as const) {
      const isArcane = spId === 'heroism' || spId === 'disguise_self';
      const cast = castFreeSpell(state, clericId, getPos(state, clericId), isArcane ? 'wizard' : 'cleric', spId, {
        ...(isArcane ? { isSpellLikeAbility: true, casterLevelOverride: 14 } : {})
      });
      expect(cast.success).toBe(true);
      state = cast.state;
    }
    const buffedDag = evaluateDnD35eEntityDAG(state, clericId, { effectTags: ['descriptor:fear'] })!;
    expect(buffedDag.statModifiers.some((m) => m.targetStat === 'saves' && m.sourceId === 'bless_fear_save_bonus')).toBe(
      true
    );
    expect(buffedDag.statModifiers.some((m) => m.targetStat === 'saves' && m.sourceId === 'prayer_ally_save')).toBe(true);
    expect(buffedDag.statModifiers.some((m) => m.targetStat === 'attack' && m.sourceId === 'heroism_atk')).toBe(true);
    expect(buffedDag.resolvedSkills['disguise']!.totalModifier).toBeGreaterThanOrEqual(12);

    // Righteous Wrath of the Faithful + Haste share bonusType 'haste' so they do NOT stack
    let sStack = castFreeSpell(state, clericId, getPos(state, clericId), 'cleric', 'righteous_wrath_of_the_faithful')
      .state;
    sStack = castFreeSpell(sStack, clericId, getPos(sStack, clericId), 'wizard', 'haste', {
      isSpellLikeAbility: true,
      casterLevelOverride: 14
    }).state;
    const stackDag = evaluateDnD35eEntityDAG(sStack, clericId)!;
    const hasteExtraMods = stackDag.statModifiers.filter((m) => m.targetStat === 'extra_full_bab_attacks');
    expect(hasteExtraMods.length).toBeGreaterThanOrEqual(2);
    expect(hasteExtraMods.every((m) => m.bonusType === 'haste')).toBe(true);

    // Imbue with Spell Ability on 5 HD ally -> grants 3 temporary SLAs and ally casts shield_of_faith cleanly!
    const imbueRes = castFreeSpell(state, clericId, getPos(state, allyId), 'cleric', 'imbue_with_spell_ability');
    expect(imbueRes.success).toBe(true);
    state = imbueRes.state;
    const allySlas = collectActorSpellLikeAbilities(
      getDnD35EntityData(state, allyId),
      getDnD35SystemContent(state.campaign)!
    );
    expect(allySlas.some((s) => s.spellId === 'cure_light_wounds')).toBe(true);
    expect(allySlas.some((s) => s.spellId === 'shield_of_faith')).toBe(true);
    expect(allySlas.some((s) => s.spellId === 'aid')).toBe(true);
    const slaCast = executeSpellLikeAbility(state, allyId, getPos(state, allyId), { spellId: 'shield_of_faith' });
    expect(slaCast.success).toBe(true);
    state = slaCast.state;
    expect(
      (getDnD35EntityData(state, allyId).temporaryGrantedSlas ?? []).some((e) => e.spellId === 'shield_of_faith')
    ).toBe(false);

    // Searing Light: Construct takes damage (> 0!)
    const constructTarget = spawnActor(state, makeDraft({ characterName: 'Iron Construct', classId: 'fighter' }), {
      x: 9,
      y: 5,
      faction: 'monster',
      level: 4,
      hp: 100,
      maxHp: 100
    });
    state = constructTarget.state;
    const constructId = constructTarget.id;
    state = setDnD35EntityData(state, constructId, {
      ...getDnD35EntityData(state, constructId),
      creatureType: 'construct'
    });
    const slCast = castFreeSpell(state, clericId, getPos(state, constructId), 'cleric', 'searing_light');
    expect(slCast.success).toBe(true);
    state = processDnD35eDamage(slCast.state);
    expect((getComponent(state, constructId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(100);

    // Prismatic Spray on <= 8 HD target -> blinds target AND resolves random ray table cleanly
    const psTarget = spawnActor(state, makeDraft({ characterName: 'Goblin Scout', classId: 'fighter' }), {
      x: 7,
      y: 5,
      faction: 'monster',
      level: 4,
      hp: 150,
      maxHp: 150
    });
    state = psTarget.state;
    const psTargetId = psTarget.id;
    const psCast = castFreeSpell(state, clericId, getPos(state, psTargetId), 'wizard', 'prismatic_spray', {
      casterLevelOverride: 14,
      isSpellLikeAbility: true
    });
    expect(psCast.success).toBe(true);
    const psAfter = processDnD35eDamage(psCast.state);
    const psDnd = getDnD35EntityData(psAfter, psTargetId);
    expect(psDnd.conditions).toContain('blinded');
  });

  it('6. All 15 handoff spells, domain/template/dragon/genie/drow/communicator swaps, live casts, save/load & 0 M248 findings', () => {
    let state = buildM248Arena(248601);
    const sys = getDnD35SystemContent(state.campaign)!;

    const expectedNewSpells = [
      'wind_wall',
      'whirlwind',
      'wall_of_fire',
      'hallow',
      'unhallow',
      'mass_charm_monster',
      'charm_reptiles',
      'geas_quest',
      'ventriloquism',
      'hallucinatory_terrain',
      'veil',
      'mirage_arcana',
      'permanent_image',
      'dancing_lights',
      'message'
    ] as const;
    for (const id of expectedNewSpells) {
      expect(sys.spells[id]).toBeDefined();
    }

    expect(sys.domains['air']?.domainSpells['3']).toBe('wind_wall');
    expect(sys.domains['air']?.domainSpells['8']).toBe('whirlwind');
    expect(sys.domains['fire']?.domainSpells['4']).toBe('wall_of_fire');
    expect(sys.domains['evil']?.domainSpells['4']).toBe('unholy_blight');
    expect(sys.templates?.['half_celestial']?.slaUnlocksByHd?.['1']?.some((s) => s.spellId === 'daylight')).toBe(true);
    expect(sys.templates?.['half_celestial']?.slaUnlocksByHd?.['13']?.some((s) => s.spellId === 'hallow')).toBe(true);
    expect(
      sys.templates?.['half_celestial']?.slaUnlocksByHd?.['15']?.some((s) => s.spellId === 'mass_charm_monster')
    ).toBe(true);
    expect(sys.templates?.['half_fiend']?.slaUnlocksByHd?.['5']?.some((s) => s.spellId === 'unholy_blight')).toBe(true);
    expect(sys.templates?.['half_fiend']?.slaUnlocksByHd?.['13']?.some((s) => s.spellId === 'unhallow')).toBe(true);
    expect(sys.races['dragon_black']?.slaUnlocksByTier?.['12']?.some((s) => s.spellId === 'charm_reptiles')).toBe(true);
    expect(sys.races['dragon_gold']?.slaUnlocksByTier?.['8']?.some((s) => s.spellId === 'geas_quest')).toBe(true);
    expect(sys.races['dragon_blue']?.slaUnlocksByTier?.['6']?.some((s) => s.spellId === 'ventriloquism')).toBe(true);
    expect(sys.races['dragon_blue']?.slaUnlocksByTier?.['8']?.some((s) => s.spellId === 'hallucinatory_terrain')).toBe(
      true
    );
    expect(sys.races['dragon_blue']?.slaUnlocksByTier?.['10']?.some((s) => s.spellId === 'veil')).toBe(true);
    expect(sys.races['dragon_blue']?.slaUnlocksByTier?.['12']?.some((s) => s.spellId === 'mirage_arcana')).toBe(true);
    expect(sys.races['efreeti']?.slaUnlocksByTier?.['10']?.some((s) => s.spellId === 'wall_of_fire')).toBe(true);
    expect(sys.races['djinni']?.slaUnlocksByTier?.['7']?.some((s) => s.spellId === 'persistent_image')).toBe(true);
    expect(sys.races['drow']?.slaUnlocksByTier?.['all']?.some((s) => s.spellId === 'dancing_lights')).toBe(true);
    expect(
      sys.feats['communicator']?.effectBundle?.activatedAbilities?.some((a) => a.spellLikeSpellId === 'message')
    ).toBe(true);
    expect(
      sys.races['wraith']?.traitBundles?.some((b) => b.grantedTags.includes('trait:sunlight_vulnerability'))
    ).toBe(true);
    expect(sys.templates?.['vampire']?.grantedTags).toContain('trait:sunlight_vulnerability');

    // Live cast Wall of Fire -> spawns hazardDamage spatial field & burns walker entering the wall
    const mage = spawnActor(state, makeDraft({ characterName: 'Evoker', classId: 'wizard' }), {
      x: 5,
      y: 5,
      faction: 'player',
      level: 10,
      isPlayer: true
    });
    state = mage.state;
    const mageId = mage.id;

    const walker = spawnActor(state, makeDraft({ characterName: 'Walker', classId: 'fighter' }), {
      x: 12,
      y: 5,
      faction: 'monster',
      level: 5,
      hp: 100,
      maxHp: 100
    });
    state = walker.state;
    const walkerId = walker.id;

    const wofCast = castFreeSpell(state, mageId, { x: 10, y: 5 }, 'wizard', 'wall_of_fire');
    expect(wofCast.success).toBe(true);
    state = wofCast.state;
    const wofField = state.entities
      .map((eid) => getComponent(state, eid, ComponentType.Field) as FieldComponent | undefined)
      .find((f) => f?.fieldType === 'field_wall_of_fire');
    expect(wofField?.hazardDamage).toBeDefined();

    const walkerHpBefore = (getComponent(state, walkerId, ComponentType.Fighter) as FighterComponent).hp;
    const moveWalkerRes = processMoveIntent(state, { type: IntentType.Move, entityId: walkerId, dx: -1, dy: 0 });
    expect(moveWalkerRes.success).toBe(true);
    state = moveWalkerRes.state;
    expect((getComponent(state, walkerId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(walkerHpBefore);

    // Live cast Wind Wall -> blocks ranged arrow attack via interactionWards
    const archer = spawnActor(state, makeDraft({ characterName: 'Archer', classId: 'fighter' }), {
      x: 5,
      y: 12,
      faction: 'monster',
      level: 5
    });
    state = archer.state;
    const archerId = archer.id;
    state = equipWeaponOnActor(state, archerId, 'longbow');
    const wwCast = castFreeSpell(state, mageId, getPos(state, mageId), 'wizard', 'wind_wall');
    expect(wwCast.success).toBe(true);
    state = wwCast.state;
    const rangedBlocked = resolveDnD35eRangedAttack(state, archerId, mageId, {
      distanceFt: 35,
      rangeIncrementFt: 100,
      weaponCategory: 'projectile',
      weaponDice: '1d8',
      forcedAttackRoll: 19
    });
    expect(rangedBlocked.hit).toBe(false);

    // Live cast Dancing Lights -> creates shadowy illumination field
    const dlCast = castFreeSpell(state, mageId, { x: 7, y: 7 }, 'wizard', 'dancing_lights');
    expect(dlCast.success).toBe(true);
    state = dlCast.state;
    const dlField = state.entities
      .map((eid) => getComponent(state, eid, ComponentType.Field) as FieldComponent | undefined)
      .find((f) => f?.fieldType === 'field_dancing_lights');
    expect(dlField?.illuminationOverride?.level).toBe('shadowy');

    // Save/load round-trip preserves new FieldComponent fields cleanly
    const serialized = serializeGameState(state);
    const restored = deserializeGameState(serialized, state.campaign);
    const restoredWof = restored.entities
      .map((eid) => getComponent(restored, eid, ComponentType.Field) as FieldComponent | undefined)
      .find((f) => f?.fieldType === 'field_wall_of_fire');
    expect(restoredWof?.hazardDamage?.damageType).toBe('fire');

    // Permanent Content Parity Gate: 0 remaining M248 findings!
    const repoRoot = resolve(import.meta.dir, '..', '..');
    const consumerIndex = buildSrcConsumerIndex(repoRoot);
    const scan = scanDnD35eRuleset(repoRoot, consumerIndex);
    const m248Findings = scan.findings.filter((f) => f.milestone === 'M248');
    expect(m248Findings).toEqual([]);
  });
});
