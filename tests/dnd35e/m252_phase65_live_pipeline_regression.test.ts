/**
 * @file Authentic cross-milestone live-pipeline regression suite for Milestone 252 (Phase 65 closeout).
 * Exercises M236–M251 mechanics composing together on the same real actors & shipped campaigns
 * through real creation, chronological level-up, equip/socketing, spellcasting, affliction,
 * combat, projectile throw, ToB stance projection, and save/load round-trip entry points.
 */

import { describe, expect, it } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { updateSpatialIndex } from '../../src/core/ecs/ecs_spatial.ts';
import { initRNG } from '../../src/core/rng.ts';
import { deserializeGameState, serializeGameState } from '../../src/core/save.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import { cureOrTreatDnD35eAfflictions } from '../../src/rulesets/dnd35e/afflictions/affliction_cure.ts';
import { exposeActorToAffliction } from '../../src/rulesets/dnd35e/afflictions/affliction_exposure.ts';
import {
  computeActorTacticalLandSpeedFt,
  resolveDrawWeaponActionCost
} from '../../src/rulesets/dnd35e/cartridge/action_budget_hydration.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { onDnD35eEntitySpawned } from '../../src/rulesets/dnd35e/cartridge/dnd35e_spawn_hydrator.ts';
import type { CharacterCreationDraft } from '../../src/rulesets/dnd35e/character_builder.ts';
import { resolveIncomingDecoyInterception } from '../../src/rulesets/dnd35e/combat/decoy_interception.ts';
import { collectActorProximityAuras } from '../../src/rulesets/dnd35e/combat/proximity_aura_resolver.ts';
import { resolveActorSavingThrow } from '../../src/rulesets/dnd35e/combat/saving_throw_resolver.ts';
import { DND35E_MANEUVER_KEY } from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { attachSocketToItem } from '../../src/rulesets/dnd35e/equipment/item_crafting.ts';
import { resolveEffectiveItemDefinition } from '../../src/rulesets/dnd35e/equipment/item_inheritance.ts';
import { resolveEffectiveArmorStats } from '../../src/rulesets/dnd35e/equipment/special_materials.ts';
import { parseEquippedItem } from '../../src/rulesets/dnd35e/equipment/weapon_profile_parser.ts';
import { collectEquippedArcaneSpellFailure } from '../../src/rulesets/dnd35e/magic/spell_cast_helpers.ts';
import { executeDnD35eSpellCast } from '../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { resolveTypedModifiersWithBreakdown } from '../../src/rulesets/dnd35e/modifiers/stacking_engine.ts';
import { getDnD35EntityData, getDnD35ItemsRegistry, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { buildAnatomyEquipmentSlots } from '../../src/systems/inventory.system.ts';
import { getActiveLightEmitters } from '../../src/systems/light_emitter.system.ts';
import { processProjectileThrow } from '../../src/systems/projectile.system.ts';
import { applyStatusEffect, removeStatusEffect } from '../../src/systems/status-effect.system.ts';
import {
  collectSuspendedStatusSets,
  isStatusEffectSuspended,
  resolveStatusMovementSpeedMultiplier
} from '../../src/systems/status/status_condition_semantics.ts';
import {
  ComponentType,
  toItemInstanceId,
  type EquipmentComponent,
  type FighterComponent,
  type InventoryComponent,
  type ItemComponent,
  type PositionComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../src/types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { isMaterialMetallic } from '../../src/utils/material_registry.ts';
import { createLiveDnD35eActor, levelUpActorTo } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildDnD35Arena(campaignId: 'dnd35e-crypt' | 'realms-of-shroudgarde', seed: number): GameState {
  initRNG(seed);
  const campaign = loadCampaignFromDisk(campaignId);
  return buildOpenArenaState(campaign, { width: 30, height: 30, playerX: 5, playerY: 5 }).state;
}

function makeDraft(
  overrides: Partial<CharacterCreationDraft> & { readonly classId: string }
): CharacterCreationDraft {
  return {
    characterName: 'M252 Hero',
    raceId: 'human',
    alignment: 'LG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 48,
    baseAbilityScores: { str: 16, dex: 14, con: 14, int: 16, wis: 18, cha: 14 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { concentration: 6, spellcraft: 4 },
    selectedFeats: [],
    knownSpells: [],
    equipmentMode: 'custom',
    customEquipmentItems: [],
    ...overrides
  };
}

function getPos(state: GameState, entityId: EntityId): { readonly x: number; readonly y: number } {
  const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent;
  return { x: pos.x, y: pos.y };
}

function getHp(state: GameState, entityId: EntityId): number {
  return (getComponent(state, entityId, ComponentType.Fighter) as FighterComponent).hp;
}

function createItemEntity(
  stateIn: GameState,
  itemId: string,
  opts?: {
    readonly enhancements?: ReadonlyArray<string>;
    readonly bonus?: number;
  }
): { readonly state: GameState; readonly itemEntityId: EntityId; readonly itemComp: ItemComponent } {
  const registry = getDnD35ItemsRegistry(stateIn.campaign);
  const def = registry[itemId];
  if (!def) {
    throw new Error(`Missing item definition "${itemId}".`);
  }
  const [s1, itemEntityId] = createEntity(stateIn);
  let next = addComponent(s1, itemEntityId, {
    type: ComponentType.Name,
    name: def.name,
    description: def.description ?? ''
  });
  const itemComp: ItemComponent = {
    type: ComponentType.Item,
    itemId,
    instanceId: toItemInstanceId(`m252_${itemId}_${itemEntityId}`),
    ...(opts?.bonus !== undefined ? { enhancementBonus: opts.bonus } : {}),
    ...(opts?.enhancements !== undefined ? { enhancements: [...opts.enhancements] } : {})
  };
  next = addComponent(next, itemEntityId, itemComp);
  return { state: next, itemEntityId, itemComp };
}

function createAndEquipItem(
  stateIn: GameState,
  actorId: EntityId,
  slotId: string,
  itemId: string,
  opts?: {
    readonly enhancements?: ReadonlyArray<string>;
    readonly bonus?: number;
  }
): { readonly state: GameState; readonly itemEntityId: EntityId; readonly inventoryIndex: number } {
  const created = createItemEntity(stateIn, itemId, opts);
  let next = created.state;
  const inv = getComponent(next, actorId, ComponentType.Inventory) as InventoryComponent;
  const inventoryIndex = inv.items.length;
  next = addComponent(next, actorId, { ...inv, items: [...inv.items, created.itemEntityId] });
  const equip = getComponent(next, actorId, ComponentType.Equipment) as EquipmentComponent;
  const updatedSlots = equip.slots.map((s) =>
    s.id === slotId ? { ...s, equippedItem: created.itemEntityId } : s
  );
  if (!updatedSlots.some((s) => s.equippedItem === created.itemEntityId)) {
    throw new Error(`Actor ${actorId} does not have equipment slot "${slotId}".`);
  }
  next = addComponent(next, actorId, { ...equip, slots: updatedSlots });
  return { state: next, itemEntityId: created.itemEntityId, inventoryIndex };
}

function setActiveMartialStance(state: GameState, entityId: EntityId, stanceId: string): GameState {
  const existing = getComponent(state, entityId, ComponentType.TacticalDoctrine) as
    | TacticalDoctrineComponent
    | undefined;
  return addComponent(state, entityId, {
    type: ComponentType.TacticalDoctrine,
    activeStanceGroups: {
      ...(existing?.activeStanceGroups ?? {}),
      [DND35E_MANEUVER_KEY.StanceGroupMartial]: [stanceId]
    },
    ...(existing?.designatedOpponentId !== undefined ? { designatedOpponentId: existing.designatedOpponentId } : {})
  });
}

function spawnNpcByArchetype(
  stateIn: GameState,
  opts: {
    readonly archetypeId: string;
    readonly name: string;
    readonly x: number;
    readonly y: number;
    readonly factionId?: string;
  }
): { readonly state: GameState; readonly entityId: EntityId } {
  let state: GameState = { ...stateIn, engineMode: EngineMode.TurnBased };
  const templateId = `m252_tpl_${opts.archetypeId}`;
  state = {
    ...state,
    campaign: {
      ...state.campaign,
      entities: {
        ...state.campaign.entities,
        [templateId]: {
          id: templateId,
          name: opts.name,
          glyph: 'D',
          color: '#ef4444',
          archetypeId: opts.archetypeId
        }
      }
    }
  };
  const [s1, entityId] = createEntity(state);
  state = s1;
  state = addComponent(state, entityId, { type: ComponentType.Template, templateId });
  state = addComponent(state, entityId, { type: ComponentType.Actor, speed: 100 });
  state = addComponent(state, entityId, { type: ComponentType.Identity, name: opts.name, mannerisms: [] });
  state = addComponent(state, entityId, { type: ComponentType.Name, name: opts.name, description: opts.name });
  state = addComponent(state, entityId, { type: ComponentType.Position, x: opts.x, y: opts.y, z: 0 });
  state = addComponent(state, entityId, { type: ComponentType.Faction, factionId: opts.factionId ?? 'monsters' });
  state = addComponent(state, entityId, { type: ComponentType.Attitude, attitude: 'hostile' });
  state = addComponent(state, entityId, {
    type: ComponentType.Fighter,
    hp: 100,
    maxHp: 100,
    attack: 5,
    defense: 10,
    level: 1,
    xp: 0,
    xpGiven: 0
  });
  state = addComponent(state, entityId, { type: ComponentType.Inventory, items: [], baseCapacity: 30 });
  state = addComponent(state, entityId, {
    type: ComponentType.Equipment,
    slots: buildAnatomyEquipmentSlots('quadruped')
  });
  state = addComponent(state, entityId, { type: ComponentType.StatusEffects, activeEffects: [] });
  state = onDnD35eEntitySpawned(state, entityId);
  state = updateSpatialIndex(state);
  return { state, entityId };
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
    actionBudget: createRoundActionBudget({ dexModifier: 2 })
  });
  return executeDnD35eSpellCast(refreshed, casterId, targetPos, {
    classId,
    spellId,
    isSpellLikeAbility: opts?.isSpellLikeAbility ?? true,
    bypassSlotSpend: true,
    bypassActionCost: true,
    ...(opts?.casterLevelOverride !== undefined ? { casterLevelOverride: opts.casterLevelOverride } : {}),
    ...(opts?.targetItemEntityId !== undefined ? { targetItemEntityId: opts.targetItemEntityId } : {})
  });
}

describe('Milestone 252 — Phase 65 Cross-Milestone Live-Pipeline Regressions', () => {
  it('composes M236/M237/M240/M246/M247/M249/M250/M251 on a real Dwarf Cleric through save/load round-trip', () => {
    let state = buildDnD35Arena('dnd35e-crypt', 252101);
    const sys = getDnD35SystemContent(state.campaign)!;

    // Real character creation + chronological level-up to Cleric 7 with wired domains (M236/M237/M240)
    const created = createLiveDnD35eActor(
      state,
      makeDraft({
        characterName: 'Thrain Ironvow',
        raceId: 'dwarf',
        classId: 'cleric',
        deityId: 'moradin',
        alignment: 'LG',
        domains: ['strength', 'good'],
        selectedFeats: ['toughness']
      }),
      { isPlayer: true, x: 5, y: 5, factionId: 'player' }
    );
    state = levelUpActorTo(created.state, created.entityId, 'cleric', 7, { skillPointTarget: 'concentration' });
    const clericId = created.entityId;
    const baseDwarfCon = evaluateDnD35eEntityDAG(state, clericId)!.dagResult.effectiveAbilities.con.base;

    // Equip M250 Mithral Shirt, Belt of Dwarvenkind, Everburning Torch, and a +1 Longsword (non-holy so Align Weapon is non-vacuous)
    const shirt = createAndEquipItem(state, clericId, 'torso_1', 'mithral_shirt');
    state = shirt.state;
    const belt = createAndEquipItem(state, clericId, 'waist_1', 'belt_of_dwarvenkind');
    state = belt.state;
    const torch = createAndEquipItem(state, clericId, 'off_hand_1', 'everburning_torch');
    state = torch.state;
    const sword = createAndEquipItem(state, clericId, 'main_hand_1', 'longsword', { bonus: 1 });
    state = sword.state;

    // Belt of Dwarvenkind: on a Dwarf, CON enhancement does NOT apply (selfTagsNone: race:dwarf), but +4 Diplomacy vs Dwarves DOES
    const postBeltDag = evaluateDnD35eEntityDAG(state, clericId)!;
    expect(postBeltDag.dagResult.effectiveAbilities.con.base).toBe(baseDwarfCon);
    const diplomacyVsDwarf = resolveTypedModifiersWithBreakdown(
      (postBeltDag.statModifiers ?? []).filter((m) => m.targetStat === 'skill:diplomacy'),
      { selfTags: postBeltDag.selfTags, targetTags: ['race:dwarf', 'subtype:dwarf'] }
    ).total;
    expect(diplomacyVsDwarf).toBe(4);

    // Before socketing Crystal of Return, drawing the longsword is a move action; after socketing, it becomes a free action
    expect(resolveDrawWeaponActionCost(state, clericId, sword.inventoryIndex)).toBe('move');
    const crystal = createItemEntity(state, 'crystal_of_return_least');
    state = crystal.state;
    const inv = getComponent(state, clericId, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(state, clericId, { ...inv, items: [...inv.items, crystal.itemEntityId] });
    const socketed = attachSocketToItem(state, clericId, sword.itemEntityId, crystal.itemEntityId);
    expect(socketed.success).toBe(true);
    state = socketed.state;
    expect(resolveDrawWeaponActionCost(state, clericId, sword.inventoryIndex)).toBe('free');

    // Verify M250 Mithral ASF (-10%: 20% chain shirt -> 10%) and Everburning Torch exact light emitter identity
    const itemsReg = getDnD35ItemsRegistry(state.campaign);
    const effShirtDef = resolveEffectiveItemDefinition(itemsReg['mithral_shirt']!, itemsReg);
    const effArmor = resolveEffectiveArmorStats(effShirtDef, { state });
    expect(effArmor?.arcaneSpellFailure).toBe(10);
    expect(collectEquippedArcaneSpellFailure(state, clericId)).toBe(10);
    const emitters = getActiveLightEmitters(state);
    const torchEmitter = emitters.find((e) => e.emitterEntityId === torch.itemEntityId);
    expect(torchEmitter).toBeDefined();
    expect(torchEmitter?.carrierEntityId).toBe(clericId);
    expect(torchEmitter?.radiusFt).toBeGreaterThanOrEqual(20);

    // Verify M240 Dwarf scoped +2 save vs spells & poison without leaking to mundane trap saves
    const dagForSave = evaluateDnD35eEntityDAG(state, clericId)!;
    const spellSave = resolveActorSavingThrow({
      state,
      entityId: clericId,
      saveType: 'will',
      saveModifier: dagForSave.dagResult.saves.will,
      dc: 30,
      effectTags: ['classification:spell'],
      forcedNaturalRoll: 10
    });
    const trapWillSave = resolveActorSavingThrow({
      state,
      entityId: clericId,
      saveType: 'will',
      saveModifier: dagForSave.dagResult.saves.will,
      dc: 30,
      effectTags: ['effect:trap'],
      forcedNaturalRoll: 10
    });
    const poisonSave = resolveActorSavingThrow({
      state,
      entityId: clericId,
      saveType: 'fort',
      saveModifier: dagForSave.dagResult.saves.fort,
      dc: 30,
      effectTags: ['effect:poison'],
      forcedNaturalRoll: 10
    });
    const trapFortSave = resolveActorSavingThrow({
      state,
      entityId: clericId,
      saveType: 'fort',
      saveModifier: dagForSave.dagResult.saves.fort,
      dc: 30,
      effectTags: ['effect:trap'],
      forcedNaturalRoll: 10
    });
    expect(spellSave.total).toBe(trapWillSave.total + 2);
    expect(poisonSave.total).toBe(trapFortSave.total + 2);

    // Verify M247 Protection from Evil suspends active Dominated mental control (without deleting it) + grants +2 deflection vs evil
    const curStatus = getComponent(state, clericId, ComponentType.StatusEffects) as StatusEffectsComponent;
    state = addComponent(state, clericId, {
      ...curStatus,
      activeEffects: [
        ...curStatus.activeEffects,
        {
          effectId: 'spell:dominate_person',
          duration: 10,
          displayName: 'Dominate Person',
          linkedConditionId: 'dominated',
          grantedTags: ['condition:dominated', 'effect:mental_control'],
          polarity: 'debuff'
        }
      ]
    });
    const isDominatedSuspended = (s: GameState): boolean => {
      const st = getComponent(s, clericId, ComponentType.StatusEffects) as StatusEffectsComponent;
      const dom = st.activeEffects.find((e) => e.effectId === 'spell:dominate_person');
      if (!dom) return false;
      return isStatusEffectSuspended(dom, undefined, collectSuspendedStatusSets(st.activeEffects));
    };
    expect(isDominatedSuspended(state)).toBe(false);

    const pfe = castFreeSpell(state, clericId, getPos(state, clericId), 'cleric', 'protection_from_evil', {
      casterLevelOverride: 7
    });
    expect(pfe.success).toBe(true);
    state = pfe.state;
    expect(isDominatedSuspended(state)).toBe(true);
    const acVsEvil = evaluateDnD35eEntityDAG(state, clericId, { targetTags: ['alignment:evil', 'alignment:CE'] })!
      .dagResult.acBreakdown.fullAC;
    const acVsGood = evaluateDnD35eEntityDAG(state, clericId, { targetTags: ['alignment:good', 'alignment:LG'] })!
      .dagResult.acBreakdown.fullAC;
    expect(acVsEvil - acVsGood).toBe(2);

    // Verify M249 Keen Edge & Align Weapon transition the +1 Longsword from 19-20 / no bypass:good -> 17-20 / bypass:good
    const getMainHandSlot = (s: GameState) =>
      (getComponent(s, clericId, ComponentType.Equipment) as EquipmentComponent).slots.find(
        (sl) => sl.id === 'main_hand_1'
      )!;
    const parsedBefore = parseEquippedItem(state, getMainHandSlot(state), 'medium', getDnD35EntityData(state, clericId))!;
    expect(parsedBefore.critThreatMin).toBe(19);
    expect(parsedBefore.bypassTags).not.toContain('bypass:good');

    const keen = castFreeSpell(state, clericId, getPos(state, clericId), 'wizard', 'keen_edge', {
      casterLevelOverride: 7,
      targetItemEntityId: sword.itemEntityId
    });
    expect(keen.success).toBe(true);
    state = keen.state;

    const align = castFreeSpell(state, clericId, getPos(state, clericId), 'cleric', 'align_weapon', {
      casterLevelOverride: 7,
      targetItemEntityId: sword.itemEntityId
    });
    expect(align.success).toBe(true);
    state = align.state;

    const parsedAfter = parseEquippedItem(state, getMainHandSlot(state), 'medium', getDnD35EntityData(state, clericId))!;
    expect(parsedAfter.critThreatMin).toBe(17);
    expect(parsedAfter.bypassTags).toContain('bypass:good');

    // Compose M249 Haste (+30 ft enhancement speed) + M251 limping (0.5x multiplier) + divine_blessing (+1 attack/AC/saves)
    const baseLandFt = sys.races['dwarf']?.movementModes?.land ?? 20;
    const speedBeforeHaste = computeActorTacticalLandSpeedFt(state, clericId, baseLandFt);
    const hasteCast = castFreeSpell(state, clericId, getPos(state, clericId), 'wizard', 'haste', {
      casterLevelOverride: 7
    });
    expect(hasteCast.success).toBe(true);
    state = hasteCast.state;
    const speedAfterHaste = computeActorTacticalLandSpeedFt(state, clericId, baseLandFt);
    expect(speedAfterHaste).toBeGreaterThan(speedBeforeHaste);

    const dagPreBless = evaluateDnD35eEntityDAG(state, clericId)!.dagResult;
    state = applyStatusEffect(state, clericId, 'divine_blessing', 10);
    const dagPostBless = evaluateDnD35eEntityDAG(state, clericId)!.dagResult;
    expect(dagPostBless.acBreakdown.fullAC).toBe(dagPreBless.acBreakdown.fullAC + 1);
    expect(dagPostBless.attackBonus).toBe(dagPreBless.attackBonus + 1);
    expect(dagPostBless.saves.fort).toBe(dagPreBless.saves.fort + 1);
    expect(dagPostBless.saves.ref).toBe(dagPreBless.saves.ref + 1);
    expect(dagPostBless.saves.will).toBe(dagPreBless.saves.will + 1);

    state = applyStatusEffect(state, clericId, 'limping', 0, undefined, undefined, { isPermanent: true });
    expect(resolveStatusMovementSpeedMultiplier(state, clericId)).toBe(0.5);
    const speedAfterLimping = computeActorTacticalLandSpeedFt(state, clericId, baseLandFt);
    expect(speedAfterLimping).toBeLessThan(speedAfterHaste);

    // Expose to M246 disease (filth_fever) and cure through live cure SPOC
    const exposed = exposeActorToAffliction({
      state,
      targetId: clericId,
      afflictionId: 'filth_fever',
      forcedSaveRoll: 1
    });
    expect(exposed.contracted).toBe(true);
    state = exposed.state;
    const cured = cureOrTreatDnD35eAfflictions({
      state,
      targetId: clericId,
      cureTags: ['effect:disease'],
      casterLevel: 7
    });
    expect(cured.curedCount).toBeGreaterThanOrEqual(1);
    state = cured.state;

    // Round-trip entire live state through JSON save/load and confirm identical invariants
    const dagBefore = evaluateDnD35eEntityDAG(state, clericId)!;
    const serialized = serializeGameState(state);
    const restored = deserializeGameState(serialized, state.campaign);
    const dagAfter = evaluateDnD35eEntityDAG(restored, clericId)!;

    expect(dagAfter.dagResult.ac).toBe(dagBefore.dagResult.ac);
    expect(dagAfter.dagResult.saves.fort).toBe(dagBefore.dagResult.saves.fort);
    expect(dagAfter.dagResult.saves.ref).toBe(dagBefore.dagResult.saves.ref);
    expect(dagAfter.dagResult.saves.will).toBe(dagBefore.dagResult.saves.will);
    expect(isDominatedSuspended(restored)).toBe(true);
    expect(resolveStatusMovementSpeedMultiplier(restored, clericId)).toBe(0.5);
    expect(computeActorTacticalLandSpeedFt(restored, clericId, baseLandFt)).toBe(speedAfterLimping);
    const parsedRestored = parseEquippedItem(
      restored,
      getMainHandSlot(restored),
      'medium',
      getDnD35EntityData(restored, clericId)
    );
    expect(parsedRestored?.critThreatMin).toBe(17);
    expect(parsedRestored?.bypassTags).toContain('bypass:good');
    expect(resolveDrawWeaponActionCost(restored, clericId, sword.inventoryIndex)).toBe('free');
    expect(getActiveLightEmitters(restored).some((e) => e.emitterEntityId === torch.itemEntityId)).toBe(true);
  });

  it('composes M242b True Dragon reversible aging, live M245 ToB stance, M248 Mirror Image, and M250 processProjectileThrow splash', () => {
    let state = buildDnD35Arena('realms-of-shroudgarde', 252202);
    const sys = getDnD35SystemContent(state.campaign)!;

    // Real Drow Wizard L7 + Warblade L4 ally using live M245 ToB stance leading_the_charge
    const wiz = createLiveDnD35eActor(
      state,
      makeDraft({
        characterName: 'Aeris Duskveil',
        raceId: 'drow',
        classId: 'wizard',
        alignment: 'CN',
        selectedFeats: ['toughness']
      }),
      { isPlayer: true, x: 5, y: 5, factionId: 'player' }
    );
    state = levelUpActorTo(wiz.state, wiz.entityId, 'wizard', 7, { skillPointTarget: 'concentration' });
    const heroId = wiz.entityId;

    const leader = createLiveDnD35eActor(
      state,
      makeDraft({
        characterName: 'Vaelen Ironblade',
        raceId: 'human',
        classId: 'warblade',
        alignment: 'LN',
        selectedFeats: ['power_attack']
      }),
      { isPlayer: false, x: 5, y: 6, factionId: 'player' }
    );
    state = levelUpActorTo(leader.state, leader.entityId, 'warblade', 4, { skillPointTarget: 'concentration' });
    const leaderId = leader.entityId;

    // Belt of Dwarvenkind on a non-Dwarf (Drow) grants +2 enhancement to CON
    const conBeforeBelt = evaluateDnD35eEntityDAG(state, heroId)!.dagResult.effectiveAbilities.con.base!;
    const drowBelt = createAndEquipItem(state, heroId, 'waist_1', 'belt_of_dwarvenkind');
    state = drowBelt.state;
    expect(evaluateDnD35eEntityDAG(state, heroId)!.dagResult.effectiveAbilities.con.base).toBe(conBeforeBelt + 2);

    // Live M245 ToB stance (leading_the_charge) projects +4 charge damage onto ally within 60 ft
    state = setActiveMartialStance(state, leaderId, 'leading_the_charge');
    const heroLtcDag = evaluateDnD35eEntityDAG(state, heroId)!;
    const chargeDmgBonus = resolveTypedModifiersWithBreakdown(
      (heroLtcDag.statModifiers ?? []).filter((m) => m.targetStat === 'damage'),
      { selfTags: [...heroLtcDag.selfTags, 'stance:charge'] }
    ).total;
    expect(chargeDmgBonus).toBe(4);

    // Cast M248 Mirror Image and confirm live decoy interception decrements remainingDecoys by 1
    const mirrorCast = castFreeSpell(state, heroId, getPos(state, heroId), 'wizard', 'mirror_image', {
      casterLevelOverride: 7
    });
    expect(mirrorCast.success).toBe(true);
    state = mirrorCast.state;
    const getRemainingDecoys = (s: GameState): number =>
      (getComponent(s, heroId, ComponentType.StatusEffects) as StatusEffectsComponent).activeEffects.find(
        (e) => e.decoyPool !== undefined
      )?.decoyPool?.remainingDecoys ?? 0;
    const decoysBefore = getRemainingDecoys(state);
    expect(decoysBefore).toBeGreaterThanOrEqual(3);

    // Spawn live M242b Adult Red Dragon with Frightful Presence & reversible age-category shift
    const dragon = spawnNpcByArchetype(state, { archetypeId: 'dragon_red_adult', name: 'Ignis', x: 8, y: 5 });
    state = dragon.state;
    const dragonId = dragon.entityId;

    expect(
      collectActorProximityAuras(
        state,
        dragonId,
        evaluateDnD35eEntityDAG(state, dragonId)!.dndData,
        evaluateDnD35eEntityDAG(state, dragonId)!.selfTags,
        sys
      ).some((a) => a.descriptor.auraId === 'frightful_presence')
    ).toBe(true);

    const intercepted = resolveIncomingDecoyInterception({
      state,
      attackerId: dragonId,
      defenderId: heroId,
      attackTotal: 32,
      forcedDecoyRoll: 2
    });
    expect(intercepted.intercepted).toBe(true);
    expect(intercepted.decoyDestroyed).toBe(true);
    state = intercepted.state;
    expect(getRemainingDecoys(state)).toBe(decoysBefore - 1);

    // Reversible magical de-aging drops Adult -> Very Young cleanly and restores on removal
    const dagAdult = evaluateDnD35eEntityDAG(state, dragonId)!;
    expect(dagAdult.dndData.ageCategoryId).toBe('adult');
    state = applyStatusEffect(state, dragonId, 'temporal_youth', 10, undefined, undefined, {
      displayName: 'Temporal Youth',
      ageStageOffset: -4,
      polarity: 'debuff'
    });
    expect(evaluateDnD35eEntityDAG(state, dragonId)?.dndData.ageCategoryId).toBe('very_young');
    state = removeStatusEffect(state, dragonId, 'temporal_youth');
    expect(evaluateDnD35eEntityDAG(state, dragonId)?.dndData.ageCategoryId).toBe('adult');

    // Live Tier 1 processProjectileThrow with M250 alchemists_fire against a non-fire-immune bandit verifies damage + burning status
    const bandit = createLiveDnD35eActor(
      state,
      makeDraft({ characterName: 'Cultist', raceId: 'human', classId: 'fighter', alignment: 'NE' }),
      { isPlayer: false, x: 6, y: 5, factionId: 'monsters' }
    );
    state = updateSpatialIndex(bandit.state);
    const banditId = bandit.entityId;
    const banditHpBefore = getHp(state, banditId);

    const flask = createItemEntity(state, 'alchemists_fire');
    state = flask.state;
    const heroInv = getComponent(state, heroId, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(state, heroId, { ...heroInv, items: [...heroInv.items, flask.itemEntityId] });

    const throwRes = processProjectileThrow(state, {
      type: IntentType.Apply,
      entityId: heroId,
      verb: 'throw',
      toolEntityId: flask.itemEntityId,
      target: { type: 'entity', entityId: banditId }
    });
    expect(throwRes.success).toBe(true);
    expect(getHp(throwRes.state, banditId)).toBeLessThan(banditHpBefore);
    const banditStatus = getComponent(throwRes.state, banditId, ComponentType.StatusEffects) as StatusEffectsComponent;
    const burnEff = banditStatus.activeEffects.find((e) => e.ongoingBurn !== undefined);
    expect(burnEff?.ongoingBurn).toEqual({ damageDice: '1d6', damageType: 'fire' });
    expect(burnEff?.grantedTags).toContain('burning');
  });

  it('hydrates shipped dnd35e-crypt, realms-of-shroudgarde, and default campaigns cleanly with aligned SRD items & statuses', () => {
    for (const dndCampId of ['dnd35e-crypt', 'realms-of-shroudgarde'] as const) {
      const state = buildDnD35Arena(dndCampId, 252303);
      const chainmail = getDnD35ItemsRegistry(state.campaign)['chainmail'];
      expect(chainmail).toBeDefined();
      expect(
        isMaterialMetallic(state, chainmail?.specialMaterial, chainmail?.tags, chainmail?.armorStats?.isMetal)
      ).toBe(true);
      expect(state.campaign.status['burning']).toBeDefined();
      expect(state.campaign.status['regeneration']).toBeDefined();
      expect(state.campaign.status['limping']?.movementSpeedMultiplier).toBe(0.5);
      expect(state.campaign.status['snared']?.movementSpeedMultiplier).toBe(0.5);
    }

    initRNG(252304);
    const classic = loadCampaignFromDisk('default');
    expect(classic.status['limping']?.movementSpeedMultiplier).toBe(0.5);
    expect(classic.status['snared']?.movementSpeedMultiplier).toBe(0.5);
  });
});
