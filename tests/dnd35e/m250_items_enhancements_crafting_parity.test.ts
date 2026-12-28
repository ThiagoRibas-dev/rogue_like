/**
 * @file Authentic live-pipeline integration tests for Milestone 250 —
 * Items, Item Enhancements & Crafting Rules:
 * - Crystal of Return (Quick Draw anti-clobbering invariant, 30-ft call, returning)
 * - Alchemical & splash thrown weapons (acid_flask, alchemists_fire, holy_water,
 *   thunderstone, tanglefoot_bag, smokestick, oil_flask, flour_pouch)
 * - Glyph Seal & Greater Glyph Seal spell storage, affixing, and one-shot trap trigger
 * - Shapesand psychoreactive matter shaping & live tool-tag projection
 * - Inherited armors (elven_chain, mithral_shirt, adamantine_breastplate, dwarven_plate,
 *   breastplate_of_command), resolveEffectiveArmorStats SPOC, and Mithral -10% ASF
 * - Item enhancements (holy/unholy negative levels, bane conditional +2/2d6, brilliant_energy light)
 * - Crafting rules "back" slot affinity
 * - Item fixes (bottle_of_air, belt_of_dwarvenkind, lens_of_detection, belt_of_giant_strength_plus*,
 *   potion_belt, darkwood_heavy_shield, everburning_torch, expandable_pole)
 * - PHB -2 improvised tool penalty without thieves_tools
 * - ammo:* compatibility validation in resolveDnD35eRangedAttack
 * - activateEquippedItemAbility SLA dispatch (Ring of Blinking -> blink)
 * - Zero M250 content-parity findings
 */

import { describe, expect, it } from 'bun:test';
import { resolve } from 'node:path';
import { addComponent, createEntity, getComponent, removeComponent, removeEntity } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { deserializeGameState, serializeGameState } from '../../src/core/save.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import type { CharacterCreationDraft } from '../../src/rulesets/dnd35e/builder/builder_types.ts';
import { resolveDrawWeaponActionCost } from '../../src/rulesets/dnd35e/cartridge/action_budget_hydration.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { resolveDnD35eRangedAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_ranged_adapter.ts';
import { resolveDnD35eProjectileImpact } from '../../src/rulesets/dnd35e/combat/splash_weapon_resolver.ts';
import { activateEquippedItemAbility } from '../../src/rulesets/dnd35e/equipment/item_activation.ts';
import { attachSocketToItem as attachCrystalViaCrafting, detachSocketFromItem } from '../../src/rulesets/dnd35e/equipment/item_crafting.ts';
import { resolveEffectiveItemDefinition } from '../../src/rulesets/dnd35e/equipment/item_inheritance.ts';
import {
  affixGlyphSeal,
  recallBoundWeaponToHand,
  revertShapedMatterItem,
  shapeMatterItem,
  storeSpellInGlyphSeal
} from '../../src/rulesets/dnd35e/equipment/item_utility_resolvers.ts';
import { resolveEffectiveArmorStats } from '../../src/rulesets/dnd35e/equipment/special_materials.ts';
import { parseEquippedItem } from '../../src/rulesets/dnd35e/equipment/weapon_profile_parser.ts';
import { collectEquippedArcaneSpellFailure } from '../../src/rulesets/dnd35e/magic/spell_cast_helpers.ts';
import { hasActorCarriedToolWithTag, resolveDungeonSkillVerb } from '../../src/rulesets/dnd35e/skills/dungeon_skill_verbs.ts';
import { getDnD35EntityData, getDnD35ItemsRegistry, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { queryActiveFieldsAtPosition } from '../../src/systems/field.system.ts';
import { buildLightEmitterFromItem, getActiveLightEmitters } from '../../src/systems/light_emitter.system.ts';
import { processProjectileThrow } from '../../src/systems/projectile.system.ts';
import { processTraps } from '../../src/systems/trigger/systemic.ts';
import {
  ComponentType,
  toItemInstanceId,
  type AIComponent,
  type EquipmentComponent,
  type FighterComponent,
  type InventoryComponent,
  type ItemComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TrapComponent
} from '../../src/types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { scanDnD35eRuleset } from '../../scripts/audit-content-parity/ruleset_checks.ts';
import { buildSrcConsumerIndex } from '../../scripts/audit-content-parity/src_consumer_index.ts';
import { createLiveDnD35eActor } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildM250Arena(seed = 250001): GameState {
  initRNG(seed);
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  return buildOpenArenaState(campaign, { width: 30, height: 30, playerX: 5, playerY: 5 }).state;
}

function makeDraft(
  overrides: Partial<CharacterCreationDraft> & { readonly classId: string }
): CharacterCreationDraft {
  return {
    characterName: 'M250 Actor',
    raceId: 'human',
    alignment: 'NG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 48,
    baseAbilityScores: { str: 14, dex: 16, con: 14, int: 14, wis: 16, cha: 12 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { search: 4, survival: 4, open_lock: 4, disable_device: 4 },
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
  const dnd = getDnD35EntityData(next, id);
  next = setDnD35EntityData(next, id, {
    ...dnd,
    actionBudget: createRoundActionBudget({ dexModifier: 3 })
  });
  return { state: next, id };
}

function createItemEntity(
  state: GameState,
  itemId: string,
  extra?: Partial<ItemComponent>
): { readonly state: GameState; readonly itemEntityId: EntityId } {
  const [s1, itemEntityId] = createEntity(state);
  const itemDef = getDnD35ItemsRegistry(s1.campaign)[itemId] ?? s1.campaign.items[itemId];
  const itemComp: ItemComponent = {
    type: ComponentType.Item,
    instanceId: toItemInstanceId(itemEntityId),
    itemId,
    quantity: 1,
    weight: itemDef?.weight ?? 1,
    identified: true,
    ...(extra ?? {})
  };
  return { state: addComponent(s1, itemEntityId, itemComp), itemEntityId };
}

function giveItemToInventory(
  state: GameState,
  actorId: EntityId,
  itemId: string,
  extra?: Partial<ItemComponent>
): { readonly state: GameState; readonly itemEntityId: EntityId } {
  const made = createItemEntity(state, itemId, extra);
  const inv = getComponent(made.state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  const nextInv: InventoryComponent = {
    type: ComponentType.Inventory,
    maxSlots: inv?.maxSlots ?? 40,
    maxWeight: inv?.maxWeight ?? 500,
    items: [...(inv?.items ?? []), made.itemEntityId]
  };
  return { state: addComponent(made.state, actorId, nextInv), itemEntityId: made.itemEntityId };
}

function equipItemInSlot(
  state: GameState,
  actorId: EntityId,
  slotType: string,
  itemEntityId: EntityId
): GameState {
  const eq = getComponent(state, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (!eq) return state;
  const idx = eq.slots.findIndex((s) => s.slotType === slotType);
  const nextSlots =
    idx >= 0
      ? eq.slots.map((s, i) => (i === idx ? { ...s, equippedItem: itemEntityId } : s))
      : [
          ...eq.slots,
          {
            id: `${slotType}_0`,
            name: slotType,
            slotType,
            equippedItem: itemEntityId
          }
        ];
  return addComponent(state, actorId, { ...eq, slots: nextSlots });
}

function attachSocketToItem(
  state: GameState,
  hostItemId: EntityId,
  crystalItemId: string
): { readonly state: GameState; readonly crystalEntityId: EntityId } {
  const made = createItemEntity(state, crystalItemId);
  const hostComp = getComponent(made.state, hostItemId, ComponentType.Item) as ItemComponent;
  const nextState = addComponent(made.state, hostItemId, {
    ...hostComp,
    attachedSockets: [...(hostComp.attachedSockets ?? []), made.itemEntityId]
  });
  return { state: nextState, crystalEntityId: made.itemEntityId };
}

describe('Milestone 250 — Items, Item Enhancements & Crafting Rules', () => {
  it('enforces Crystal of Return Quick Draw anti-clobbering invariant, 30-ft recall, and returning', () => {
    let state = buildM250Arena();
    // Character WITHOUT Quick Draw feat
    const noFeat = spawnActor(state, makeDraft({ classId: 'fighter', selectedFeats: [] }), {
      x: 5,
      y: 5,
      isPlayer: true
    });
    state = noFeat.state;
    const swordSocketed = giveItemToInventory(state, noFeat.id, 'longsword');
    state = attachSocketToItem(swordSocketed.state, swordSocketed.itemEntityId, 'crystal_of_return_least').state;
    const plainDagger = giveItemToInventory(state, noFeat.id, 'dagger');
    state = plainDagger.state;

    // Socketed weapon draws as free action; plain weapon still takes a move action.
    expect(resolveDrawWeaponActionCost(state, noFeat.id, 0)).toBe('free');
    expect(resolveDrawWeaponActionCost(state, noFeat.id, 1)).toBe('move');

    // Character WITH Quick Draw feat retains free draw before AND after equipping/unequipping crystal weapon
    const withFeat = spawnActor(
      state,
      makeDraft({ classId: 'fighter', selectedFeats: ['quick_draw'] }),
      { x: 6, y: 5 }
    );
    state = withFeat.state;
    const featCrystalSword = giveItemToInventory(state, withFeat.id, 'longsword');
    state = attachSocketToItem(featCrystalSword.state, featCrystalSword.itemEntityId, 'crystal_of_return_least').state;
    const featPlainDagger = giveItemToInventory(state, withFeat.id, 'dagger');
    state = featPlainDagger.state;

    state = equipItemInSlot(state, withFeat.id, 'main_hand', featCrystalSword.itemEntityId);
    expect(resolveDrawWeaponActionCost(state, withFeat.id, 1)).toBe('free');
    state = equipItemInSlot(state, withFeat.id, 'main_hand', featPlainDagger.itemEntityId);
    expect(resolveDrawWeaponActionCost(state, withFeat.id, 0)).toBe('free');
    expect(resolveDrawWeaponActionCost(state, withFeat.id, 1)).toBe('free');

    // Lesser crystal: live attachSocketToItem stamps boundOwnerId, enforces owner-only 30-ft recall & RTwP budget
    const dropped = giveItemToInventory(state, noFeat.id, 'longsword', { enhancementBonus: 1 });
    state = dropped.state;
    const lesserCrystal = giveItemToInventory(state, noFeat.id, 'crystal_of_return_lesser');
    state = lesserCrystal.state;
    const attachedRes = attachCrystalViaCrafting(state, noFeat.id, dropped.itemEntityId, lesserCrystal.itemEntityId);
    expect(attachedRes.success).toBe(true);
    state = attachedRes.state;
    const boundComp = getComponent(state, dropped.itemEntityId, ComponentType.Item) as ItemComponent;
    expect(boundComp.boundOwnerId).toBe(noFeat.id);

    // Drop weapon at 50 ft (> 30 ft) -> rejected
    const ownerInv = getComponent(state, noFeat.id, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(state, noFeat.id, {
      ...ownerInv,
      items: ownerInv.items.filter((id) => id !== dropped.itemEntityId)
    });
    state = addComponent(state, dropped.itemEntityId, {
      type: ComponentType.Position,
      x: 5 + 10, // 50 ft away > 30 ft
      y: 5
    });
    const tooFar = recallBoundWeaponToHand(state, noFeat.id, dropped.itemEntityId);
    expect(tooFar.success).toBe(false);

    // Move within 25 ft -> another actor (withFeat) cannot steal owner's bound weapon
    state = addComponent(state, dropped.itemEntityId, {
      type: ComponentType.Position,
      x: 5 + 5, // 25 ft away <= 30 ft
      y: 5
    });
    const stolenAttempt = recallBoundWeaponToHand(state, withFeat.id, dropped.itemEntityId);
    expect(stolenAttempt.success).toBe(false);

    // Owner succeeds in RTwP mode too and consumes move action budget
    const rtwpState: GameState = { ...state, engineMode: EngineMode.RTwP };
    const recalled = recallBoundWeaponToHand(rtwpState, noFeat.id, dropped.itemEntityId);
    expect(recalled.success).toBe(true);
    const eqAfter = getComponent(recalled.state, noFeat.id, ComponentType.Equipment) as EquipmentComponent;
    expect(eqAfter.slots.some((s) => s.equippedItem === dropped.itemEntityId)).toBe(true);

    // Detaching crystal clears boundOwnerId
    const detachedRes = detachSocketFromItem(state, noFeat.id, dropped.itemEntityId, lesserCrystal.itemEntityId);
    expect(detachedRes.success).toBe(true);
    expect(
      (getComponent(detachedRes.state, dropped.itemEntityId, ComponentType.Item) as ItemComponent).boundOwnerId
    ).toBeUndefined();

    // Greater crystal sets isReturning on parsed weapon profile
    const returningSword = createItemEntity(state, 'longsword');
    state = attachSocketToItem(returningSword.state, returningSword.itemEntityId, 'crystal_of_return_greater').state;
    const profile = parseEquippedItem(
      state,
      { id: 'main_hand_0', name: 'main_hand', slotType: 'main_hand', equippedItem: returningSword.itemEntityId },
      'medium'
    );
    expect(profile?.isReturning).toBe(true);
  });

  it('resolves alchemical & splash thrown weapons declaratively via processProjectileThrow', () => {
    let state = buildM250Arena();
    const thrower = spawnActor(state, makeDraft({ classId: 'fighter' }), { x: 5, y: 5, isPlayer: true });
    state = thrower.state;
    const humanTarget = spawnActor(state, makeDraft({ classId: 'fighter', raceId: 'human', alignment: 'TN' }), {
      x: 8,
      y: 5,
      faction: 'monster'
    });
    state = humanTarget.state;
    const bystander = spawnActor(state, makeDraft({ classId: 'fighter', raceId: 'human', alignment: 'TN' }), {
      x: 9,
      y: 5,
      faction: 'monster'
    });
    state = bystander.state;
    const undeadTarget = spawnActor(state, makeDraft({ classId: 'fighter', raceId: 'skeleton', alignment: 'NE' }), {
      x: 8,
      y: 9,
      faction: 'monster'
    });
    state = undeadTarget.state;

    const getHp = (s: GameState, id: EntityId): number =>
      (getComponent(s, id, ComponentType.Fighter) as FighterComponent).hp;

    // Acid flask: direct + 1 splash
    const acid = giveItemToInventory(state, thrower.id, 'acid_flask');
    const hpTargetBeforeAcid = getHp(acid.state, humanTarget.id);
    const hpBystanderBeforeAcid = getHp(acid.state, bystander.id);
    const acidRes = processProjectileThrow(acid.state, {
      type: IntentType.Apply,
      entityId: thrower.id,
      verb: 'throw',
      toolEntityId: acid.itemEntityId,
      target: { type: 'entity', entityId: humanTarget.id }
    });
    expect(acidRes.success).toBe(true);
    expect(getHp(acidRes.state, humanTarget.id)).toBeLessThan(hpTargetBeforeAcid);
    expect(getHp(acidRes.state, bystander.id)).toBeLessThan(hpBystanderBeforeAcid);

    // Alchemist's fire: direct + ongoingBurn SPOC without mutating static campaign.status
    const alch = giveItemToInventory(state, thrower.id, 'alchemists_fire');
    const statusRefBefore = alch.state.campaign.status;
    const alchRes = processProjectileThrow(alch.state, {
      type: IntentType.Apply,
      entityId: thrower.id,
      verb: 'throw',
      toolEntityId: alch.itemEntityId,
      target: { type: 'entity', entityId: humanTarget.id }
    });
    expect(alchRes.success).toBe(true);
    expect(alchRes.state.campaign.status).toBe(statusRefBefore);
    const alchStatus = getComponent(alchRes.state, humanTarget.id, ComponentType.StatusEffects) as
      | StatusEffectsComponent
      | undefined;
    const burnEff = alchStatus?.activeEffects.find((e) => e.ongoingBurn !== undefined);
    expect(burnEff?.ongoingBurn).toEqual({ damageDice: '1d6', damageType: 'fire' });
    expect(burnEff?.grantedTags).toContain('burning');

    // Holy water: 0 damage vs TN humanoid, damages undead
    const hwNeutral = giveItemToInventory(state, thrower.id, 'holy_water');
    const hpNeutralBefore = getHp(hwNeutral.state, humanTarget.id);
    const hwNeutralRes = processProjectileThrow(hwNeutral.state, {
      type: IntentType.Apply,
      entityId: thrower.id,
      verb: 'throw',
      toolEntityId: hwNeutral.itemEntityId,
      target: { type: 'entity', entityId: humanTarget.id }
    });
    expect(getHp(hwNeutralRes.state, humanTarget.id)).toBe(hpNeutralBefore);

    const hwUndead = giveItemToInventory(state, thrower.id, 'holy_water');
    const hpUndeadBefore = getHp(hwUndead.state, undeadTarget.id);
    const hwUndeadRes = processProjectileThrow(hwUndead.state, {
      type: IntentType.Apply,
      entityId: thrower.id,
      verb: 'throw',
      toolEntityId: hwUndead.itemEntityId,
      target: { type: 'entity', entityId: undeadTarget.id }
    });
    expect(getHp(hwUndeadRes.state, undeadTarget.id)).toBeLessThan(hpUndeadBefore);

    // Thunderstone: emits acoustic sound event (alerting nearby hostile AI) and applies deafened on failed Fort save
    const frailTarget = spawnActor(
      state,
      makeDraft({
        classId: 'wizard',
        baseAbilityScores: { str: 8, dex: 10, con: 4, int: 14, wis: 10, cha: 10 }
      }),
      { x: 8, y: 8, faction: 'monster' }
    );
    const stateWithAiListener = addComponent(frailTarget.state, frailTarget.id, {
      type: ComponentType.AI,
      behavior: 'melee',
      alertnessState: 'unaware'
    });
    const thunder = giveItemToInventory(stateWithAiListener, thrower.id, 'thunderstone');
    initRNG(250003); // Deterministic low save roll for frail wizard
    const thunderRes = processProjectileThrow(thunder.state, {
      type: IntentType.Apply,
      entityId: thrower.id,
      verb: 'throw',
      toolEntityId: thunder.itemEntityId,
      target: { type: 'tile', x: 8, y: 8 }
    });
    expect(thunderRes.success).toBe(true);
    const alertedAi = getComponent(thunderRes.state, frailTarget.id, ComponentType.AI) as AIComponent | undefined;
    expect(alertedAi?.alertnessState).toBe('alerted');
    expect(alertedAi?.lastHeardPos).toEqual({ x: 8, y: 8 });
    const frailStatus = getComponent(thunderRes.state, frailTarget.id, ComponentType.StatusEffects) as
      | StatusEffectsComponent
      | undefined;
    expect(frailStatus?.activeEffects.some((e) => e.effectId === 'deafened')).toBe(true);

    // Flour pouch: applies dusted
    const flour = giveItemToInventory(state, thrower.id, 'flour_pouch');
    const flourRes = processProjectileThrow(flour.state, {
      type: IntentType.Apply,
      entityId: thrower.id,
      verb: 'throw',
      toolEntityId: flour.itemEntityId,
      target: { type: 'entity', entityId: humanTarget.id }
    });
    expect(flourRes.success).toBe(true);
    const flourStatus = getComponent(flourRes.state, humanTarget.id, ComponentType.StatusEffects) as
      | StatusEffectsComponent
      | undefined;
    expect(flourStatus?.activeEffects.some((e) => e.effectId === 'dusted')).toBe(true);

    // Tanglefoot bag: direct hit applies entangled (2d4 duration) and missed scatter does NOT immobilize
    const tangle = giveItemToInventory(state, thrower.id, 'tanglefoot_bag');
    const tangleRes = processProjectileThrow(tangle.state, {
      type: IntentType.Apply,
      entityId: thrower.id,
      verb: 'throw',
      toolEntityId: tangle.itemEntityId,
      target: { type: 'entity', entityId: humanTarget.id }
    });
    expect(tangleRes.success).toBe(true);
    const tangleStatus = getComponent(tangleRes.state, humanTarget.id, ComponentType.StatusEffects) as
      | StatusEffectsComponent
      | undefined;
    const entangledEff = tangleStatus?.activeEffects.find((e) => e.effectId === 'entangled');
    expect(entangledEff).toBeDefined();
    expect(entangledEff!.duration).toBeGreaterThanOrEqual(2);
    expect(entangledEff!.duration).toBeLessThanOrEqual(8);

    const tangleMiss = giveItemToInventory(state, thrower.id, 'tanglefoot_bag');
    const tangleComp = getComponent(tangleMiss.state, tangleMiss.itemEntityId, ComponentType.Item) as ItemComponent;
    const tangleDef = getDnD35ItemsRegistry(tangleMiss.state.campaign)['tanglefoot_bag']!;
    const missImpact = resolveDnD35eProjectileImpact(tangleMiss.state, {
      throwerId: thrower.id,
      itemEntityId: tangleMiss.itemEntityId,
      itemComp: tangleComp,
      itemDef: tangleDef,
      impactX: 8,
      impactY: 5,
      impactZ: 0,
      missed: true
    });
    const missStatus = getComponent(missImpact.state, humanTarget.id, ComponentType.StatusEffects) as
      | StatusEffectsComponent
      | undefined;
    expect(missStatus?.activeEffects.some((e) => e.effectId === 'immobilized' || e.effectId === 'entangled')).toBe(
      false
    );

    // Stacked smokestick (charges: 2) spawns smoke FieldComponent at (7, 7) and decrements charges to 1 without double-consuming
    const smoke = giveItemToInventory(state, thrower.id, 'smokestick', { charges: 2 });
    const smokeRes = processProjectileThrow(smoke.state, {
      type: IntentType.Apply,
      entityId: thrower.id,
      verb: 'throw',
      toolEntityId: smoke.itemEntityId,
      target: { type: 'tile', x: 7, y: 7 }
    });
    expect(smokeRes.success).toBe(true);
    expect(queryActiveFieldsAtPosition(smokeRes.state, 7, 7).some((f) => f.field.fieldType === 'smoke')).toBe(true);
    expect(smokeRes.state.entities.includes(smoke.itemEntityId)).toBe(true);
    expect((getComponent(smokeRes.state, smoke.itemEntityId, ComponentType.Item) as ItemComponent).charges).toBe(1);

    // Oil flask deploys a real oil FieldComponent at (8, 6)
    const oil = giveItemToInventory(state, thrower.id, 'oil_flask');
    const oilRes = processProjectileThrow(oil.state, {
      type: IntentType.Apply,
      entityId: thrower.id,
      verb: 'throw',
      toolEntityId: oil.itemEntityId,
      target: { type: 'tile', x: 8, y: 6 }
    });
    expect(oilRes.success).toBe(true);
    expect(queryActiveFieldsAtPosition(oilRes.state, 8, 6).some((f) => f.field.fieldType === 'oil')).toBe(true);
  });

  it('stores, affixes, and discharges glyph_seal & glyph_seal_greater exactly once', () => {
    let state = buildM250Arena();
    const caster = spawnActor(state, makeDraft({ classId: 'wizard' }), { x: 5, y: 5, isPlayer: true });
    state = caster.state;
    const intruder = spawnActor(state, makeDraft({ classId: 'fighter' }), {
      x: 10,
      y: 10,
      faction: 'monster'
    });
    state = intruder.state;

    // Lesser glyph seal rejects level 3 spell, accepts level 1 spell
    const lesser = giveItemToInventory(state, caster.id, 'glyph_seal');
    state = lesser.state;
    const tooHigh = storeSpellInGlyphSeal(state, caster.id, lesser.itemEntityId, {
      spellId: 'fireball',
      spellLevel: 3,
      casterLevel: 5,
      classId: 'wizard',
      saveDc: 15
    });
    expect(tooHigh.success).toBe(false);

    const stored = storeSpellInGlyphSeal(state, caster.id, lesser.itemEntityId, {
      spellId: 'magic_missile',
      spellLevel: 1,
      casterLevel: 3,
      classId: 'wizard',
      saveDc: 13
    });
    expect(stored.success).toBe(true);
    state = stored.state;

    const affixed = affixGlyphSeal(state, caster.id, lesser.itemEntityId, 10, 10, 0);
    expect(affixed.success).toBe(true);
    expect(affixed.trapEntityId).toBeDefined();
    state = affixed.state;

    // MIC p. 161: Search/Disable DC = 25 + spell level (26 for 1st-level Magic Missile)
    const armedTrap = getComponent(state, affixed.trapEntityId!, ComponentType.Trap) as TrapComponent;
    expect(armedTrap.searchDc).toBe(26);
    expect(armedTrap.disableDc).toBe(26);

    // Save/load round-trip preserves TrapComponent.storedSpellPayload, searchDc, and disableDc
    const restoredState = deserializeGameState(serializeGameState(state), state.campaign);
    const restoredTrap = getComponent(restoredState, affixed.trapEntityId!, ComponentType.Trap) as TrapComponent;
    expect(restoredTrap.searchDc).toBe(26);
    expect(restoredTrap.disableDc).toBe(26);
    expect(restoredTrap.storedSpellPayload?.spellId).toBe('magic_missile');

    // Even if original caster left the area (removed from state.entities), trap still safely discharges
    const stateWithoutCaster = removeEntity(restoredState, caster.id);
    const hpBefore = (getComponent(stateWithoutCaster, intruder.id, ComponentType.Fighter) as FighterComponent).hp;
    const triggeredState = processTraps(stateWithoutCaster, intruder.id);
    const hpAfter = (getComponent(triggeredState, intruder.id, ComponentType.Fighter) as FighterComponent).hp;
    expect(hpAfter).toBeLessThan(hpBefore);

    // Payload cleared after first trigger; cannot re-fire
    const trapAfter = getComponent(triggeredState, affixed.trapEntityId!, ComponentType.Trap) as TrapComponent;
    expect(trapAfter.storedSpellPayload).toBeUndefined();
    expect(trapAfter.triggered).toBe(true);
    expect(trapAfter.armed).toBe(false);
    const retriggerState = processTraps(triggeredState, intruder.id);
    expect((getComponent(retriggerState, intruder.id, ComponentType.Fighter) as FighterComponent).hp).toBe(hpAfter);

    // Greater glyph seal accepts level 5 spell
    const greater = giveItemToInventory(state, caster.id, 'glyph_seal_greater');
    const greaterStored = storeSpellInGlyphSeal(greater.state, caster.id, greater.itemEntityId, {
      spellId: 'cone_of_cold',
      spellLevel: 5,
      casterLevel: 9,
      classId: 'wizard',
      saveDc: 18
    });
    expect(greaterStored.success).toBe(true);
  });

  it('shapes shapesand into mundane tools, weapons, and light sources while blocking all magical targets', () => {
    let state = buildM250Arena();
    const actor = spawnActor(state, makeDraft({ classId: 'rogue' }), { x: 5, y: 5, isPlayer: true });
    state = actor.state;
    const sand = giveItemToInventory(state, actor.id, 'shapesand');
    state = sand.state;

    expect(hasActorCarriedToolWithTag(state, actor.id, 'thieves_tools')).toBe(false);

    // Rejects magical items across all schemas (magic tag, magical tag, spellStorageProfile, socketDescriptor)
    expect(shapeMatterItem(state, actor.id, sand.itemEntityId, 'belt_of_dwarvenkind', 20).success).toBe(false);
    expect(shapeMatterItem(state, actor.id, sand.itemEntityId, 'everburning_torch', 20).success).toBe(false);
    expect(shapeMatterItem(state, actor.id, sand.itemEntityId, 'glyph_seal', 20).success).toBe(false);
    expect(shapeMatterItem(state, actor.id, sand.itemEntityId, 'crystal_of_return_least', 20).success).toBe(false);
    // Rejects item heavier than 12 lbs
    expect(shapeMatterItem(state, actor.id, sand.itemEntityId, 'breastplate', 20).success).toBe(false);
    // Fails on low Wis check roll (d20=1 + WIS 3 = 4 < 16)
    expect(shapeMatterItem(state, actor.id, sand.itemEntityId, 'thieves_tools', 1).success).toBe(false);

    // Succeeds on d20=15 (+3 = 18 >= 16) and projects thieves_tools tag (even when moved out of inventory into equipment slot)
    const ok = shapeMatterItem(state, actor.id, sand.itemEntityId, 'thieves_tools', 15);
    expect(ok.success).toBe(true);
    state = ok.state;
    expect(hasActorCarriedToolWithTag(state, actor.id, 'thieves_tools')).toBe(true);

    // Save/load round-trip preserves ItemComponent.shapedAsItemId
    const reloaded = deserializeGameState(serializeGameState(state), state.campaign);
    expect((getComponent(reloaded, sand.itemEntityId, ComponentType.Item) as ItemComponent).shapedAsItemId).toBe(
      'thieves_tools'
    );

    const invBeforeEq = getComponent(state, actor.id, ComponentType.Inventory) as InventoryComponent;
    const equippedSandState = equipItemInSlot(
      addComponent(state, actor.id, {
        ...invBeforeEq,
        items: invBeforeEq.items.filter((id) => id !== sand.itemEntityId)
      }),
      actor.id,
      'off_hand',
      sand.itemEntityId
    );
    expect(hasActorCarriedToolWithTag(equippedSandState, actor.id, 'thieves_tools')).toBe(true);

    // Shaping into a weapon (longsword) projects category: 'weapon' and parses via parseEquippedItem
    const shapedWeapon = shapeMatterItem(state, actor.id, sand.itemEntityId, 'longsword', 18);
    expect(shapedWeapon.success).toBe(true);
    const weaponProfile = parseEquippedItem(
      shapedWeapon.state,
      { id: 'main_hand_0', name: 'main_hand', slotType: 'main_hand', equippedItem: sand.itemEntityId },
      'medium'
    );
    expect(weaponProfile).toBeDefined();
    expect(weaponProfile?.weaponDice).toBe('1d8');

    // Shaping into a mundane light source (torch) builds a LightEmitterComponent via buildLightEmitterFromItem
    const shapedTorch = shapeMatterItem(state, actor.id, sand.itemEntityId, 'torch', 18);
    expect(shapedTorch.success).toBe(true);
    const torchEmitter = buildLightEmitterFromItem(shapedTorch.state, sand.itemEntityId);
    expect(torchEmitter).toBeDefined();
    expect(torchEmitter!.radiusFt).toBeGreaterThanOrEqual(20);

    // Revert clears shapedAsItemId
    state = revertShapedMatterItem(state, sand.itemEntityId);
    expect(hasActorCarriedToolWithTag(state, actor.id, 'thieves_tools')).toBe(false);
  });

  it('resolves inherited armors cleanly and applies Mithral -10% ASF reduction', () => {
    let state = buildM250Arena();
    const sys = getDnD35SystemContent(state.campaign)!;
    const registry = getDnD35ItemsRegistry(state.campaign);

    for (const id of [
      'elven_chain',
      'mithral_shirt',
      'adamantine_breastplate',
      'dwarven_plate',
      'breastplate_of_command'
    ]) {
      const resolved = resolveEffectiveItemDefinition(registry[id]!, registry);
      const effArmor = resolveEffectiveArmorStats(resolved);
      expect(effArmor).toBeDefined();
      expect(effArmor!.armorBonus).toBeGreaterThan(0);
    }

    // Mithral Shirt has base chain_shirt ASF 20% - 10% mithral = 10%
    const wiz = spawnActor(state, makeDraft({ classId: 'wizard' }), { x: 5, y: 5, isPlayer: true });
    state = wiz.state;
    const mShirt = giveItemToInventory(state, wiz.id, 'mithral_shirt');
    state = equipItemInSlot(mShirt.state, wiz.id, 'torso', mShirt.itemEntityId);
    expect(collectEquippedArcaneSpellFailure(state, wiz.id)).toBe(10);

    // Crafting rules include "back" slot for ability_cha, deflection_bonus, resistance_saves
    const commonEffects = sys.craftingRules['default']?.commonEffects;
    expect(commonEffects?.['ability_cha']?.allowedSlots).toContain('back');
    expect(commonEffects?.['deflection_bonus']?.allowedSlots).toContain('back');
    expect(commonEffects?.['resistance_saves']?.allowedSlots).toContain('back');

    // darkwood_heavy_shield has no duplicate "shield" tag
    const shieldTags = registry['darkwood_heavy_shield']!.tags ?? [];
    expect(shieldTags.filter((t) => t === 'shield').length).toBe(1);

    // belt_of_giant_strength_plus{2,4,6} and potion_belt occupy "waist"
    for (const id of [
      'belt_of_giant_strength_plus2',
      'belt_of_giant_strength_plus4',
      'belt_of_giant_strength_plus6',
      'potion_belt'
    ]) {
      expect(registry[id]!.equippable?.slot).toBe('waist');
    }

    // bottle_of_air grants suffocation & gas immunities
    expect(registry['bottle_of_air']!.effectBundle?.immunities).toContain('suffocation');
    expect(registry['bottle_of_air']!.effectBundle?.immunities).toContain('gas');
  });

  it('enforces real holy negative-level penalties, brilliant_energy & everburning_torch light, and validate-execute-commit SLA activation', () => {
    let state = buildM250Arena();
    const sys = getDnD35SystemContent(state.campaign)!;

    // Bane enhancement metadata
    const bane = sys.itemEnhancements?.['bane'];
    expect(bane?.requiresDesignatedCreatureType).toBe(true);
    expect(bane?.conditionalEnhancementBonusDelta).toBe(2);
    expect(bane?.conditionalExtraDamageDice).toBe('2d6');

    // Evil wielder holding Holy weapon suffers real -1 attack/saves/skills and -5 max HP, restored on unequip
    const evilActor = spawnActor(state, makeDraft({ classId: 'fighter', alignment: 'LE' }), {
      x: 5,
      y: 5,
      isPlayer: true
    });
    state = evilActor.state;
    const dagBefore = evaluateDnD35eEntityDAG(state, evilActor.id)!;
    const holySword = giveItemToInventory(state, evilActor.id, 'longsword', {
      enhancements: ['holy', 'brilliant_energy']
    });
    state = equipItemInSlot(holySword.state, evilActor.id, 'main_hand', holySword.itemEntityId);
    const evilDag = evaluateDnD35eEntityDAG(state, evilActor.id)!;
    expect(evilDag.dagResult.attackBonus).toBe(dagBefore.dagResult.attackBonus - 1);
    expect(evilDag.dagResult.saves.fort).toBe(dagBefore.dagResult.saves.fort - 1);
    expect(evilDag.dagResult.saves.ref).toBe(dagBefore.dagResult.saves.ref - 1);
    expect(evilDag.dagResult.saves.will).toBe(dagBefore.dagResult.saves.will - 1);
    expect(evilDag.dagResult.maxHp).toBe(dagBefore.dagResult.maxHp - 5);
    expect(evilDag.resolvedSkills['search']!.totalModifier).toBe(
      dagBefore.resolvedSkills['search']!.totalModifier - 1
    );

    // Unequipping Holy weapon cleanly restores all stats without mutating dndData.negativeLevels
    const eqBeforeUnequip = getComponent(state, evilActor.id, ComponentType.Equipment) as EquipmentComponent;
    const unequippedState = addComponent(state, evilActor.id, {
      ...eqBeforeUnequip,
      slots: eqBeforeUnequip.slots.map((s) =>
        s.equippedItem === holySword.itemEntityId ? { ...s, equippedItem: null } : s
      )
    });
    const dagAfterUnequip = evaluateDnD35eEntityDAG(unequippedState, evilActor.id)!;
    expect(dagAfterUnequip.dagResult.saves.fort).toBe(dagBefore.dagResult.saves.fort);
    expect(dagAfterUnequip.dagResult.maxHp).toBe(dagBefore.dagResult.maxHp);
    expect(dagAfterUnequip.dagResult.attackBonus).toBe(dagBefore.dagResult.attackBonus);

    // Brilliant energy + everburning_torch produce live active light emitters
    const torch = giveItemToInventory(state, evilActor.id, 'everburning_torch');
    state = torch.state;
    state = addComponent(state, torch.itemEntityId, { type: ComponentType.Position, x: 5, y: 5 });
    const emitters = getActiveLightEmitters(state);
    expect(emitters.some((e) => e.radiusFt >= 20)).toBe(true);
    expect(emitters.some((e) => e.emitterEntityId === torch.itemEntityId)).toBe(true);
    expect(emitters.some((e) => e.emitterEntityId === holySword.itemEntityId)).toBe(true);

    // Ring of Blinking SLA dispatch executes blink and applies active blinking status
    const blinkActor = spawnActor(state, makeDraft({ classId: 'fighter' }), { x: 8, y: 8 });
    state = blinkActor.state;
    const ring = giveItemToInventory(state, blinkActor.id, 'ring_of_blinking');
    state = equipItemInSlot(ring.state, blinkActor.id, 'finger', ring.itemEntityId);
    const actRes = activateEquippedItemAbility(state, blinkActor.id, ring.itemEntityId, 'ring_of_blinking_cast');
    expect(actRes.success).toBe(true);
    const blinkStatuses = getComponent(actRes.state, blinkActor.id, ComponentType.StatusEffects) as
      | StatusEffectsComponent
      | undefined;
    expect(
      blinkStatuses?.activeEffects.some((e) => e.effectId.includes('blink') || e.linkedConditionId === 'blinking')
    ).toBe(true);

    // Validate -> Execute -> Commit: failed SLA activation (no PositionComponent) spends ZERO action budget or charges
    const noPosState = removeComponent(state, blinkActor.id, ComponentType.Position);
    const budgetBeforeFail = getDnD35EntityData(noPosState, blinkActor.id).actionBudget;
    const poolBeforeFail = getComponent(noPosState, ring.itemEntityId, ComponentType.ResourcePool) as
      | ResourcePoolComponent
      | undefined;
    const failedAct = activateEquippedItemAbility(noPosState, blinkActor.id, ring.itemEntityId, 'ring_of_blinking_cast');
    expect(failedAct.success).toBe(false);
    expect(getDnD35EntityData(failedAct.state, blinkActor.id).actionBudget).toEqual(budgetBeforeFail);
    expect(getComponent(failedAct.state, ring.itemEntityId, ComponentType.ResourcePool)).toEqual(poolBeforeFail);
  });

  it('validates ammo:* compatibility (including inherited weapons) and live item skill/probe contexts', () => {
    let state = buildM250Arena();
    const archer = spawnActor(state, makeDraft({ classId: 'fighter' }), { x: 5, y: 5, isPlayer: true });
    state = archer.state;
    const target = spawnActor(state, makeDraft({ classId: 'fighter' }), { x: 10, y: 5, faction: 'monster' });
    state = target.state;

    // Test with an inherited ranged weapon (inherits weaponStats.ammunitionType from baseItemId: longbow)
    const longbowDef = getDnD35ItemsRegistry(state.campaign)['longbow']!;
    state = {
      ...state,
      campaign: {
        ...state.campaign,
        items: {
          ...state.campaign.items,
          inherited_test_longbow: {
            id: 'inherited_test_longbow',
            name: 'Elven Test Longbow',
            description: 'Inherited longbow without inline weaponStats.',
            glyph: longbowDef.glyph,
            fg: longbowDef.fg,
            bg: longbowDef.bg,
            category: 'weapon',
            weight: longbowDef.weight,
            baseItemId: 'longbow',
            enhancementBonus: 1,
            equippable: longbowDef.equippable
          }
        }
      }
    };
    const bow = giveItemToInventory(state, archer.id, 'inherited_test_longbow');
    state = equipItemInSlot(bow.state, archer.id, 'main_hand', bow.itemEntityId);
    const bolts = giveItemToInventory(state, archer.id, 'crossbow_bolts_10', { charges: 10 });
    state = bolts.state;
    const arrows = giveItemToInventory(state, archer.id, 'arrows_20', { charges: 20 });
    state = arrows.state;

    // Crossbow bolts with inherited bow must be rejected
    const wrongAmmo = resolveDnD35eRangedAttack(state, archer.id, target.id, {
      distanceFt: 25,
      rangeIncrementFt: 100,
      weaponCategory: 'projectile',
      weaponDice: '1d8',
      ammoItemEntityId: bolts.itemEntityId,
      forcedAttackRoll: 15
    });
    expect(wrongAmmo.allowed).toBe(false);
    expect(wrongAmmo.hit).toBe(false);
    expect(wrongAmmo.ammoOutcome).toBe('none');

    // Arrows with inherited bow succeed and consume 1 arrow
    const rightAmmo = resolveDnD35eRangedAttack(state, archer.id, target.id, {
      distanceFt: 25,
      rangeIncrementFt: 100,
      weaponCategory: 'projectile',
      weaponDice: '1d8',
      ammoItemEntityId: arrows.itemEntityId,
      ammoRemaining: 20,
      forcedAttackRoll: 18
    });
    expect(rightAmmo.allowed).toBe(true);
    expect(rightAmmo.ammoRemainingAfter).toBe(19);

    // Belt of Dwarvenkind (-2 CHA skill vs non-dwarf/gnome/halfling, +2 Search stonework) & Lens of Detection (+5 tracking)
    const baseDiplHuman = evaluateDnD35eEntityDAG(state, archer.id, {
      targetTags: ['type:humanoid', 'race:human']
    })!.resolvedSkills['diplomacy']!.totalModifier;
    const baseSearchStone = evaluateDnD35eEntityDAG(state, archer.id, {
      effectTags: ['skill_context:stonework']
    })!.resolvedSkills['search']!.totalModifier;
    const baseSurvTrack = evaluateDnD35eEntityDAG(state, archer.id, {
      effectTags: ['skill_context:tracking']
    })!.resolvedSkills['survival']!.totalModifier;

    const belt = giveItemToInventory(state, archer.id, 'belt_of_dwarvenkind');
    const beltState = equipItemInSlot(belt.state, archer.id, 'waist', belt.itemEntityId);
    const withBeltHumanDipl = evaluateDnD35eEntityDAG(beltState, archer.id, {
      targetTags: ['type:humanoid', 'race:human']
    })!.resolvedSkills['diplomacy']!.totalModifier;
    const withBeltStoneSearch = evaluateDnD35eEntityDAG(beltState, archer.id, {
      effectTags: ['skill_context:stonework']
    })!.resolvedSkills['search']!.totalModifier;
    expect(withBeltHumanDipl).toBe(baseDiplHuman - 2);
    expect(withBeltStoneSearch).toBe(baseSearchStone + 2);

    const lens = giveItemToInventory(beltState, archer.id, 'lens_of_detection');
    const gearState = equipItemInSlot(lens.state, archer.id, 'face', lens.itemEntityId);
    const withBeltAndLensStoneSearch = evaluateDnD35eEntityDAG(gearState, archer.id, {
      effectTags: ['skill_context:stonework']
    })!.resolvedSkills['search']!.totalModifier;
    const withLensTrack = evaluateDnD35eEntityDAG(gearState, archer.id, {
      effectTags: ['skill_context:tracking']
    })!.resolvedSkills['survival']!.totalModifier;
    expect(withBeltAndLensStoneSearch).toBe(baseSearchStone + 7);
    expect(withLensTrack).toBe(baseSurvTrack + 5);

    // Expandable Pole probes a trap 2 tiles away (10 ft <= probeReachFt 11) via resolveDungeonSkillVerb
    const [trapS1, trapId] = createEntity(state);
    let trapState = addComponent(trapS1, trapId, { type: ComponentType.Position, x: 7, y: 5 });
    trapState = addComponent(trapState, trapId, {
      type: ComponentType.Trap,
      triggerId: 'spike_trap',
      triggered: false,
      armed: true
    });
    const pole = giveItemToInventory(trapState, archer.id, 'expandable_pole');
    const probeRes = resolveDungeonSkillVerb(pole.state, {
      type: IntentType.Apply,
      entityId: archer.id,
      verb: 'apply',
      toolEntityId: pole.itemEntityId,
      target: { type: 'tile', x: 7, y: 5 }
    });
    expect(probeRes?.success).toBe(true);

    // Open Lock verb enforces -2 improvised penalty without thieves_tools vs 0 with thieves_tools (trained rogue)
    const rogue = spawnActor(
      state,
      makeDraft({ classId: 'rogue', skillRanks: { open_lock: 4 } }),
      { x: 5, y: 8 }
    );
    const [lockS1, lockId] = createEntity(rogue.state);
    let lockState = addComponent(lockS1, lockId, { type: ComponentType.Position, x: 6, y: 8 });
    lockState = addComponent(lockState, lockId, {
      type: ComponentType.Lock,
      locked: true,
      difficulty: 20
    });
    initRNG(250099);
    const unlockNoTools = resolveDungeonSkillVerb(lockState, {
      type: IntentType.Apply,
      entityId: rogue.id,
      verb: 'unlock',
      target: { type: 'entity', entityId: lockId }
    });
    const tools = giveItemToInventory(lockState, rogue.id, 'thieves_tools');
    initRNG(250099);
    const unlockWithTools = resolveDungeonSkillVerb(tools.state, {
      type: IntentType.Apply,
      entityId: rogue.id,
      verb: 'unlock',
      target: { type: 'entity', entityId: lockId }
    });
    const noToolsLog = unlockNoTools?.state.messages.at(-1)?.text ?? '';
    const withToolsLog = unlockWithTools?.state.messages.at(-1)?.text ?? '';
    const extractRoll = (msg: string): number => {
      const m = msg.match(/roll:\s*(-?\d+)/i);
      return m ? Number(m[1]) : Number.NaN;
    };
    const noToolsRoll = extractRoll(noToolsLog);
    const withToolsRoll = extractRoll(withToolsLog);
    expect(Number.isFinite(noToolsRoll)).toBe(true);
    expect(withToolsRoll - noToolsRoll).toBe(2);
  });

  it('achieves zero M250 content-parity findings across the ruleset', () => {
    const repoRoot = resolve(import.meta.dir, '..', '..');
    const srcIndex = buildSrcConsumerIndex(repoRoot);
    const scan = scanDnD35eRuleset(repoRoot, srcIndex);
    const m250Findings = scan.findings.filter((f) => f.milestone === 'M250');
    expect(m250Findings).toEqual([]);
  });
});
