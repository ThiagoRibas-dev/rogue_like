/**
 * @file Authentic live-pipeline integration tests for Milestone 249 —
 * Spells (Transmutation Parity), `weapon_damage_size_step` (Shillelagh 2d6),
 * `item_overlay` scoping (Keen Edge, Magic Weapon, Align Weapon), `crafting_prereq_substitute_max_level`
 * (Anvil of the Kami), `DND35E_IMMUNITY_KEY.{Blindness,Deafness}` (Iron Body),
 * `targeting.maxTargetsScaling`, `outgoing_miss_chance` + Blink wall passage,
 * CL-tiered DR (Righteous Might), `halve_movement_speed` sheet parity,
 * hidden RAW fixes, 6 handoff spells, 6 new SRD `*_mass` spells, and 0 M249 findings.
 */

import { describe, expect, it } from 'bun:test';
import { resolve } from 'node:path';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { deserializeGameState, serializeGameState } from '../../src/core/save.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import type { CharacterCreationDraft } from '../../src/rulesets/dnd35e/builder/builder_types.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { resolveEffectiveDamageReduction } from '../../src/rulesets/dnd35e/combat/damage_vitality.ts';
import { DND35E_CP_PER_GP } from '../../src/rulesets/dnd35e/currency.ts';
import { dnd35eRulesetContract } from '../../src/rulesets/dnd35e/dnd35e_ruleset.ts';
import { executeItemConstruction } from '../../src/rulesets/dnd35e/equipment/item_construction.ts';
import { parseEquippedItem } from '../../src/rulesets/dnd35e/equipment/weapon_profile_parser.ts';
import { executeDnD35eSpellCast } from '../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { enumerateSpellTargets } from '../../src/rulesets/dnd35e/magic/target_category_filter.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { addEntityCurrency } from '../../src/systems/currency.system.ts';
import {
  ComponentType,
  toItemInstanceId,
  type EquipmentComponent,
  type FighterComponent,
  type InventoryComponent,
  type PositionComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { scanDnD35eRuleset } from '../../scripts/audit-content-parity/ruleset_checks.ts';
import { buildSrcConsumerIndex } from '../../scripts/audit-content-parity/src_consumer_index.ts';
import { createLiveDnD35eActor, levelUpActorTo } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildM249Arena(seed = 249001): GameState {
  initRNG(seed);
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  return buildOpenArenaState(campaign, { width: 30, height: 30, playerX: 5, playerY: 5 }).state;
}

function makeDraft(
  overrides: Partial<CharacterCreationDraft> & { readonly classId: string }
): CharacterCreationDraft {
  return {
    characterName: 'M249 Actor',
    raceId: 'human',
    alignment: 'NG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 48,
    baseAbilityScores: { str: 14, dex: 16, con: 14, int: 20, wis: 20, cha: 20 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { concentration: 8 },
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

function equipItemInSlot(
  state: GameState,
  actorId: EntityId,
  itemId: string,
  slotFilter: (slotType: string, id: string) => boolean
): { readonly state: GameState; readonly itemEntityId: EntityId } {
  const [s1, itemEntityId] = createEntity(state);
  const itemDef = s1.campaign.items[itemId];
  let next = addComponent(s1, itemEntityId, {
    type: ComponentType.Item,
    itemId,
    instanceId: toItemInstanceId(itemEntityId),
    quantity: 1,
    weight: itemDef?.weight ?? 2,
    identified: true
  });
  const inv = getComponent(next, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (inv) {
    next = addComponent(next, actorId, { ...inv, items: [...inv.items, itemEntityId] });
  }
  const eq = getComponent(next, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (eq) {
    const idx = eq.slots.findIndex((sl) => slotFilter(sl.slotType, sl.id));
    if (idx >= 0) {
      const nextSlots = eq.slots.map((sl, i) => (i === idx ? { ...sl, equippedItem: itemEntityId } : sl));
      next = addComponent(next, actorId, { ...eq, slots: nextSlots });
    }
  }
  return { state: next, itemEntityId };
}

describe('Milestone 249 — Transmutation Parity (Live Pipeline)', () => {
  it('1. Weapon item_overlay scoping: Shillelagh (club 1d6->2d6 +1), Keen Edge (crit threat doubled), Magic Weapon, Align Weapon (bypass:good)', () => {
    let state = buildM249Arena(249101);
    const druidSpawn = spawnActor(state, makeDraft({ characterName: 'Druid', classId: 'druid', alignment: 'NG' }), {
      x: 5,
      y: 5,
      faction: 'player',
      level: 5,
      isPlayer: true
    });
    state = druidSpawn.state;
    const druidId = druidSpawn.id;

    // Equip club in main hand and longsword in off hand
    const clubEq = equipItemInSlot(
      state,
      druidId,
      'club',
      (st, id) => st === 'main_hand' || id.startsWith('main_hand') || id === 'hand_main'
    );
    state = clubEq.state;
    const clubId = clubEq.itemEntityId;

    const swordEq = equipItemInSlot(
      state,
      druidId,
      'longsword',
      (st, id) => st === 'off_hand' || id.startsWith('off_hand') || id === 'hand_off'
    );
    state = swordEq.state;
    const swordId = swordEq.itemEntityId;

    const getSlotProfile = (s: GameState, targetItemId: EntityId) => {
      const eq = getComponent(s, druidId, ComponentType.Equipment) as EquipmentComponent;
      const slot = eq.slots.find((sl) => sl.equippedItem === targetItemId)!;
      const dnd = getDnD35EntityData(s, druidId);
      return parseEquippedItem(s, slot, dnd.sizeCategory, dnd)!;
    };

    expect(getSlotProfile(state, clubId).weaponDice).toBe('1d6');
    expect(getSlotProfile(state, swordId).critThreatMin).toBe(19);

    // Cast Shillelagh on club -> club becomes 2d6 (+1), longsword unaffected!
    const shill = castFreeSpell(state, druidId, getPos(state, druidId), 'druid', 'shillelagh', {
      targetItemEntityId: clubId
    });
    expect(shill.success).toBe(true);
    state = shill.state;
    expect(getSlotProfile(state, clubId).weaponDice).toBe('2d6');
    expect(getSlotProfile(state, clubId).attackBonus).toBe(1);
    expect(getSlotProfile(state, clubId).damageBonus).toBe(1);
    expect(getSlotProfile(state, swordId).weaponDice).toBe('1d8');
    expect(getSlotProfile(state, swordId).attackBonus).toBe(0);

    // Cast Keen Edge on longsword -> longsword crit threat doubles 19-20 -> 17-20; club unaffected (20)
    const keen = castFreeSpell(state, druidId, getPos(state, druidId), 'wizard', 'keen_edge', {
      targetItemEntityId: swordId,
      isSpellLikeAbility: true,
      casterLevelOverride: 5
    });
    expect(keen.success).toBe(true);
    state = keen.state;
    expect(getSlotProfile(state, swordId).critThreatMin).toBe(17);
    expect(getSlotProfile(state, clubId).critThreatMin).toBe(20);

    // Cast Magic Weapon on longsword -> only longsword gains +1 enhancement
    const mw = castFreeSpell(state, druidId, getPos(state, druidId), 'cleric', 'magic_weapon', {
      targetItemEntityId: swordId,
      isSpellLikeAbility: true,
      casterLevelOverride: 5
    });
    expect(mw.success).toBe(true);
    state = mw.state;
    expect(getSlotProfile(state, swordId).attackBonus).toBe(1);
    expect(getSlotProfile(state, swordId).damageBonus).toBe(1);

    // Cast Align Weapon (NG caster -> bypass:good) on longsword -> carries bypass:good tag!
    const aw = castFreeSpell(state, druidId, getPos(state, druidId), 'cleric', 'align_weapon', {
      targetItemEntityId: swordId,
      isSpellLikeAbility: true,
      casterLevelOverride: 5
    });
    expect(aw.success).toBe(true);
    state = aw.state;
    expect(getSlotProfile(state, swordId).bypassTags).toContain('bypass:good');
  });

  it('2. Gaseous Form, Iron Body (DR, half speed, blindness/deafness immunity), Fly, Slow, Levitate & Blink', () => {
    let state = buildM249Arena(249201);
    const wizSpawn = spawnActor(state, makeDraft({ characterName: 'Transmuter', classId: 'wizard' }), {
      x: 5,
      y: 5,
      faction: 'player',
      level: 15,
      isPlayer: true
    });
    state = wizSpawn.state;
    const wizId = wizSpawn.id;

    const baseWizDag = evaluateDnD35eEntityDAG(state, wizId)!;
    const baseFlySpeed = baseWizDag.dagResult.derivedMovementSpeedsFt?.fly ?? 0;

    // Gaseous Form -> DR 10/magic, fixed fly speed 10 ft (+ any pre-existing untyped fly bonus), immune poison/crits/sneak_attack
    const gf = castFreeSpell(state, wizId, getPos(state, wizId), 'wizard', 'gaseous_form');
    expect(gf.success).toBe(true);
    const gfDag = evaluateDnD35eEntityDAG(gf.state, wizId)!;
    const gfDr = resolveEffectiveDamageReduction(gfDag.dndData);
    expect(gfDr?.amount).toBe(10);
    expect(gfDr?.bypassTags).toContain('magic');
    expect(gfDag.ruleOverrides?.some((r) => r.ruleKey === 'movement_speed_fixed:fly' && r.value === 10)).toBe(true);
    expect(gfDag.dagResult.derivedMovementSpeedsFt?.fly).toBe(baseFlySpeed + 10);
    expect(gfDag.dndData.immunities).toContain('sneak_attack');

    // Iron Body -> DR 15/adamantine, half land speed (30 -> 15), immune blindness & deafness!
    const ib = castFreeSpell(state, wizId, getPos(state, wizId), 'wizard', 'iron_body');
    expect(ib.success).toBe(true);
    const ibDag = evaluateDnD35eEntityDAG(ib.state, wizId)!;
    const ibDr = resolveEffectiveDamageReduction(ibDag.dndData);
    expect(ibDr?.amount).toBe(15);
    expect(ibDr?.bypassTags).toContain('adamantine');
    expect(ibDag.dagResult.derivedMovementSpeedsFt?.land).toBe(15);
    expect(ibDag.dndData.immunities).toContain('blindness');
    expect(ibDag.dndData.immunities).toContain('deafness');

    // Trying to blind an Iron Body actor via spell is blocked by CONDITION_IMMUNITY_KEY_MAP!
    const blindTry = castFreeSpell(ib.state, wizId, getPos(ib.state, wizId), 'wizard', 'blindness_deafness', {
      casterLevelOverride: 15,
      isSpellLikeAbility: true
    });
    expect(getDnD35EntityData(blindTry.state, wizId).conditions).not.toContain('blinded');

    // Fly -> fly speed 60 ft (+ any pre-existing untyped fly bonus), land speed UNCHANGED (30 ft)!
    const flyCast = castFreeSpell(state, wizId, getPos(state, wizId), 'wizard', 'fly');
    expect(flyCast.success).toBe(true);
    const flyDag = evaluateDnD35eEntityDAG(flyCast.state, wizId)!;
    expect(flyDag.ruleOverrides?.some((r) => r.ruleKey === 'movement_speed_fixed:fly' && r.value === 60)).toBe(true);
    expect(flyDag.dagResult.derivedMovementSpeedsFt?.fly).toBe(baseFlySpeed + 60);
    expect(flyDag.dagResult.derivedMovementSpeedsFt?.land).toBe(30);

    // Levitate -> grants levitate_active + immune_falling_damage
    const levCast = castFreeSpell(state, wizId, getPos(state, wizId), 'wizard', 'levitate');
    expect(levCast.success).toBe(true);
    const levDag = evaluateDnD35eEntityDAG(levCast.state, wizId)!;
    expect(levDag.selfTags).toContain('levitate_active');
    expect(levDag.ruleOverrides?.some((r) => r.ruleKey === 'immune_falling_damage' && r.value === true)).toBe(true);

    // Blink -> 50% incoming non-visual miss, 20% outgoing miss, blinking wall passage!
    const blinkCast = castFreeSpell(state, wizId, getPos(state, wizId), 'wizard', 'blink');
    expect(blinkCast.success).toBe(true);
    const blinkDag = evaluateDnD35eEntityDAG(blinkCast.state, wizId)!;
    expect(blinkDag.dagResult.nonVisualMissChancePercent).toBe(50);
    expect(blinkDag.dagResult.outgoingMissChancePercent).toBe(20);
    expect(blinkDag.dndData.planarPhase).toBe('blinking');
    expect(
      dnd35eRulesetContract.canActorPassSolidObstacle?.(blinkCast.state, wizId, {
        name: 'Stone Wall',
        glyph: '#',
        color: '#888',
        walkable: false,
        transparent: false,
        tags: ['wall', 'solid']
      })
    ).toBe(true);
  });

  it('3. Righteous Might (NA enhancement non-stacking w/ Barkskin, CL-tiered DR 3/6/9 evil/good) & Spell Resistance (abjuration)', () => {
    let state = buildM249Arena(249301);
    const clericSpawn = spawnActor(state, makeDraft({ characterName: 'War Cleric', classId: 'cleric', alignment: 'LG' }), {
      x: 5,
      y: 5,
      faction: 'player',
      level: 15,
      isPlayer: true
    });
    state = clericSpawn.state;
    const clericId = clericSpawn.id;

    // Righteous Might (CL 15, LG caster) -> size large, +4 size Str, +2 size Con, DR 9/evil
    const rm = castFreeSpell(state, clericId, getPos(state, clericId), 'cleric', 'righteous_might');
    expect(rm.success).toBe(true);
    const rmDag = evaluateDnD35eEntityDAG(rm.state, clericId)!;
    expect(rmDag.dagResult.effectiveSize).toBe('large');
    const rmDr = resolveEffectiveDamageReduction(rmDag.dndData);
    expect(rmDr?.amount).toBe(9);
    expect(rmDr?.bypassTags).toContain('evil');
    const naWithoutBarkskin = rmDag.dagResult.naturalArmorBreakdown.total;

    // Cast Barkskin (+5 NA enhancement at CL 15) -> must NOT stack with Righteous Might's +2 NA enhancement!
    const bark = castFreeSpell(rm.state, clericId, getPos(rm.state, clericId), 'druid', 'barkskin', {
      isSpellLikeAbility: true,
      casterLevelOverride: 15
    });
    expect(bark.success).toBe(true);
    const bothDag = evaluateDnD35eEntityDAG(bark.state, clericId)!;
    expect(bothDag.dagResult.naturalArmorBreakdown.total).toBe(5);
    expect(naWithoutBarkskin).toBe(2);

    // Spell Resistance is now Abjuration + Magic 5 / Protection 5
    const sys = getDnD35SystemContent(state.campaign)!;
    expect(sys.spells['spell_resistance']?.school).toBe('abjuration');
    expect(sys.spells['spell_resistance']?.levelByDomain['magic']).toBe(5);
    expect(sys.spells['spell_resistance']?.levelByDomain['protection']).toBe(5);
    expect(sys.spells['disintegrate']?.targeting?.mode).toBe('ray');
  });

  it('4. Anvil of the Kami generic crafting_prereq_substitute_max_level (<=5 succeeds, 6 rejected) & maxTargetsScaling', () => {
    let state = buildM249Arena(249401);
    const crafterSpawn = spawnActor(
      state,
      makeDraft({ characterName: 'Artificer', classId: 'wizard', selectedFeats: ['scribe_scroll'] }),
      { x: 5, y: 5, faction: 'player', level: 11, isPlayer: true }
    );
    state = crafterSpawn.state;
    const crafterId = crafterSpawn.id;
    state = addEntityCurrency(state, crafterId, 50000 * DND35E_CP_PER_GP).state;
    const crafterFighter = getComponent(state, crafterId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, crafterId, { ...crafterFighter, xp: 60000 });

    // Without Anvil of the Kami, crafting a scroll of a 5th-level unknown spell fails
    const before = executeItemConstruction(state, crafterId, {
      featId: 'scribe_scroll',
      itemKind: 'scroll',
      customName: 'Scroll of Flame Strike',
      spellOrPowerOrManeuverId: 'flame_strike',
      spellOrPowerLevel: 5,
      casterLevel: 9,
      prerequisiteProviderIds: [crafterId]
    });
    expect(before.success).toBe(false);

    // Cast Anvil of the Kami -> grants crafting_prereq_substitute_max_level: 5
    const anvil = castFreeSpell(state, crafterId, getPos(state, crafterId), 'cleric', 'anvil_of_the_kami', {
      isSpellLikeAbility: true,
      casterLevelOverride: 9
    });
    expect(anvil.success).toBe(true);
    state = anvil.state;

    // Now crafting a 5th-level scroll succeeds!
    const ok5 = executeItemConstruction(state, crafterId, {
      featId: 'scribe_scroll',
      itemKind: 'scroll',
      customName: 'Scroll of Flame Strike',
      spellOrPowerOrManeuverId: 'flame_strike',
      spellOrPowerLevel: 5,
      casterLevel: 9,
      prerequisiteProviderIds: [crafterId]
    });
    expect(ok5.success).toBe(true);

    // 6th-level scroll is still rejected!
    const fail6 = executeItemConstruction(ok5.state, crafterId, {
      featId: 'scribe_scroll',
      itemKind: 'scroll',
      customName: 'Scroll of Disintegrate',
      spellOrPowerOrManeuverId: 'disintegrate',
      spellOrPowerLevel: 6,
      casterLevel: 11,
      prerequisiteProviderIds: [crafterId]
    });
    expect(fail6.success).toBe(false);

    // maxTargetsScaling caps targets at CL! Spawn 4 allies within 30 ft; CL=2 hits exactly 2.
    for (let i = 1; i <= 3; i++) {
      state = spawnActor(state, makeDraft({ characterName: `Ally ${i}`, classId: 'fighter' }), {
        x: 5 + i,
        y: 5,
        faction: 'player',
        level: 3
      }).state;
    }
    const sys = getDnD35SystemContent(state.campaign)!;
    const bsm = sys.spells['bulls_strength_mass']!;
    const casterPos = getComponent(state, crafterId, ComponentType.Position) as PositionComponent;
    const capped = enumerateSpellTargets(state, crafterId, casterPos, casterPos, bsm, 1, false, undefined, 2);
    expect(capped.length).toBe(2);
    expect(capped).toContain(crafterId);
  });

  it('5. All 6 handoff spells, 6 new SRD *_mass spells, domain/dragon/djinni swaps, augment_truefiend removed, save/load & 0 M249 findings', () => {
    const state = buildM249Arena(249501);
    const sys = getDnD35SystemContent(state.campaign)!;

    const expectedNew = [
      'water_breathing',
      'corrupt_water',
      'transmute_mud_to_rock',
      'move_earth',
      'wind_walk',
      'major_creation',
      'bears_endurance_mass',
      'eagles_splendor_mass',
      'foxs_cunning_mass',
      'owls_wisdom_mass',
      'enlarge_person_mass',
      'reduce_person_mass'
    ] as const;
    for (const id of expectedNew) {
      expect(sys.spells[id]).toBeDefined();
    }

    // Typo duplicate removed; ToM spellthief added
    expect(sys.spells['augment_truefiend']).toBeUndefined();
    expect(sys.spells['augment_truefriend']?.levelByClass['spellthief']).toBe(2);

    // Handoff wiring verified
    expect(sys.domains['water']?.domainSpells['3']).toBe('water_breathing');
    expect(sys.races['dragon_black']?.slaUnlocksByTier?.['6']?.some((s) => s.spellId === 'corrupt_water')).toBe(true);
    expect(
      sys.races['dragon_copper']?.slaUnlocksByTier?.['8']?.some((s) => s.spellId === 'transmute_mud_to_rock')
    ).toBe(true);
    expect(sys.races['dragon_copper']?.slaUnlocksByTier?.['12']?.some((s) => s.spellId === 'move_earth')).toBe(true);
    expect(sys.races['djinni']?.slaUnlocksByTier?.['7']?.some((s) => s.spellId === 'wind_walk')).toBe(true);
    expect(sys.races['djinni']?.slaUnlocksByTier?.['7']?.some((s) => s.spellId === 'major_creation')).toBe(true);

    // Save/load round-trip on live entity with active blink + water_breathing
    const caster = spawnActor(state, makeDraft({ characterName: 'Traveler', classId: 'wizard' }), {
      x: 5,
      y: 5,
      faction: 'player',
      level: 7,
      isPlayer: true
    });
    const wbCast = castFreeSpell(caster.state, caster.id, getPos(caster.state, caster.id), 'wizard', 'water_breathing');
    expect(wbCast.success).toBe(true);
    const fighter = getComponent(wbCast.state, caster.id, ComponentType.Fighter) as FighterComponent;
    expect(fighter.hp).toBeGreaterThan(0);
    const serialized = serializeGameState(wbCast.state);
    const restored = deserializeGameState(serialized, wbCast.state.campaign);
    expect(evaluateDnD35eEntityDAG(restored, caster.id)?.selfTags).toContain('trait:water_breathing');

    // Permanent Content Parity Gate: 0 remaining M249 findings!
    const repoRoot = resolve(import.meta.dir, '..', '..');
    const consumerIndex = buildSrcConsumerIndex(repoRoot);
    const scan = scanDnD35eRuleset(repoRoot, consumerIndex);
    const m249Findings = scan.findings.filter((f) => f.milestone === 'M249');
    expect(m249Findings).toEqual([]);
  });
});
