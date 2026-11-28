import { describe, expect, test } from 'bun:test';
import {
  buildItemAbilityEffectId,
  buildPoolEffectId,
  buildSpeakCreatureTypeTag,
  CONSOLE_EFFECT_ID_PREFIX,
  parseItemAbilityEffectId
} from '../src/constants/protocol_keys.constants.ts';
import { doesAttackBypassDR, mitigateIncomingDamage } from '../src/rulesets/dnd35e/combat/damage_vitality.ts';
import {
  buildBypassTag,
  buildNaturalLimbMagicTag,
  buildNaturalLimbTag,
  DR_BYPASS_KEY,
  hasBypassTag,
  normalizeBypassTag
} from '../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { applyMaterialPhysics } from '../src/rulesets/dnd35e/equipment/special_materials.ts';
import type { ItemDefinition } from '../src/types/campaign/item.ts';

describe('M194.2 Protocol Key Registries & DR Bypass Normalization', () => {
  test('Tier 1 Console protocol builders and parsers round-trip and reject malformed inputs', () => {
    const abilityEffId = buildItemAbilityEffectId(42, 'belt_of_battle_standard');
    expect(abilityEffId).toBe(`${CONSOLE_EFFECT_ID_PREFIX.ItemAbility}42:belt_of_battle_standard`);
    expect(parseItemAbilityEffectId(abilityEffId)).toEqual({
      itemEntityId: 42,
      abilityId: 'belt_of_battle_standard'
    });
    expect(parseItemAbilityEffectId('item_ability:7:nested:sub:id')).toEqual({
      itemEntityId: 7,
      abilityId: 'nested:sub:id'
    });
    expect(parseItemAbilityEffectId('item_ability:abc:foo')).toBeUndefined();
    expect(parseItemAbilityEffectId('item_ability:-1:foo')).toBeUndefined();
    expect(parseItemAbilityEffectId('item_ability:1:')).toBeUndefined();
    expect(parseItemAbilityEffectId('pool:turn_undead')).toBeUndefined();

    expect(buildPoolEffectId('turn_undead')).toBe('pool:turn_undead');
    expect(buildSpeakCreatureTypeTag('undead')).toBe('lang:speak_creature_type:undead');
  });

  test('normalizeBypassTag and hasBypassTag unify bare keys, bypass:*, material:*, and alchemical_silver', () => {
    expect(normalizeBypassTag('magic')).toBe(DR_BYPASS_KEY.Magic);
    expect(normalizeBypassTag('bypass:magic')).toBe(DR_BYPASS_KEY.Magic);
    expect(normalizeBypassTag('material:cold_iron')).toBe(DR_BYPASS_KEY.ColdIron);
    expect(normalizeBypassTag('alchemical_silver')).toBe(DR_BYPASS_KEY.Silver);

    expect(hasBypassTag([buildBypassTag(DR_BYPASS_KEY.Magic), 'slashing'], DR_BYPASS_KEY.Magic)).toBe(true);
    expect(hasBypassTag([buildBypassTag(DR_BYPASS_KEY.Incorporeal)], DR_BYPASS_KEY.Incorporeal)).toBe(true);
    expect(hasBypassTag(['incorporeal'], DR_BYPASS_KEY.Incorporeal)).toBe(true);
    expect(buildNaturalLimbTag('claw#0')).toBe('natural_limb:claw#0');
    expect(buildNaturalLimbMagicTag('claw#0')).toBe('natural_limb_magic:claw#0');
  });

  test('Magic (+1), Special Materials (Adamantine, Cold Iron, Silver), Alignment (Holy), and DR/All bypass DR & hardness cleanly', () => {
    // 1. +1 Weapon ('bypass:magic') bypasses DR 5/magic
    const drMagic = { amount: 5, bypassTags: [DR_BYPASS_KEY.Magic] };
    expect(doesAttackBypassDR(drMagic, [buildBypassTag(DR_BYPASS_KEY.Magic), 'slashing'])).toBe(true);
    expect(doesAttackBypassDR(drMagic, [DR_BYPASS_KEY.Magic, 'piercing'])).toBe(true);
    expect(doesAttackBypassDR(drMagic, ['slashing'])).toBe(false);

    // 2. Balor DR 15/good and cold_iron (requireAllTags: true)
    const drBalor = { amount: 15, bypassTags: [DR_BYPASS_KEY.Good, DR_BYPASS_KEY.ColdIron], requireAllTags: true };
    const baseLongsword: ItemDefinition = {
      id: 'test_longsword',
      name: 'Test Longsword',
      description: 'Test',
      glyph: '/',
      fg: '#fff',
      bg: 'transparent',
      category: 'weapon',
      weight: 4,
      baseValue: 15,
      tags: ['slashing']
    };
    const coldIronWeapon = applyMaterialPhysics(baseLongsword, 'cold_iron');
    expect(doesAttackBypassDR(drBalor, coldIronWeapon.tags ?? [])).toBe(false);
    expect(
      doesAttackBypassDR(drBalor, [...(coldIronWeapon.tags ?? []), buildBypassTag(DR_BYPASS_KEY.Good)])
    ).toBe(true);

    // 3. Clay Golem DR 10/adamantine and bludgeoning + Object Hardness < 20 bypass
    const drGolem = {
      amount: 10,
      bypassTags: [DR_BYPASS_KEY.Adamantine, DR_BYPASS_KEY.Bludgeoning],
      requireAllTags: true
    };
    const adamantineMaul = applyMaterialPhysics({ ...baseLongsword, tags: ['bludgeoning'] }, 'adamantine');
    expect(doesAttackBypassDR(drGolem, adamantineMaul.tags ?? [])).toBe(true);

    const softDoorMit = mitigateIncomingDamage({
      rawDamage: 20,
      damageType: 'bludgeoning',
      attackBypassTags: adamantineMaul.tags ?? [],
      objectHardness: 10
    });
    expect(softDoorMit.finalDamage).toBe(20); // Adamantine ignores hardness < 20

    const hardWallMit = mitigateIncomingDamage({
      rawDamage: 25,
      damageType: 'bludgeoning',
      attackBypassTags: adamantineMaul.tags ?? [],
      objectHardness: 20
    });
    expect(hardWallMit.finalDamage).toBe(5); // Hardness >= 20 still applies

    // 4. Silver bypass (Alchemical Silver bypasses DR/silver; strict D&D 3.5e Mithral does NOT)
    const silverDagger = applyMaterialPhysics({ ...baseLongsword, tags: ['piercing'] }, 'silver');
    expect(doesAttackBypassDR({ amount: 10, bypassTags: [DR_BYPASS_KEY.Silver] }, silverDagger.tags ?? [])).toBe(true);
    const mithralSword = applyMaterialPhysics(baseLongsword, 'mithral');
    expect(doesAttackBypassDR({ amount: 10, bypassTags: [DR_BYPASS_KEY.Silver] }, mithralSword.tags ?? [])).toBe(false);

    // 5. SRD Rule: Spells/Supernatural/bypassesDr ('bypass:all') bypass even DR X/-
    const drDash = { amount: 10, bypassTags: [DR_BYPASS_KEY.None] };
    expect(doesAttackBypassDR(drDash, [buildBypassTag(DR_BYPASS_KEY.Adamantine), 'slashing'])).toBe(false);
    expect(doesAttackBypassDR(drDash, [buildBypassTag(DR_BYPASS_KEY.All), 'slashing'])).toBe(true);
  });

  test('Audit Fixes: Adamantine object smashing bypasses hardness < 20 and physical-damage spells bypass DR X/-', async () => {
    const { buildGameState, loadCampaignFromDisk } = await import('./helpers.ts');
    const { addComponent, createEntity, getComponent } = await import('../src/core/ecs.ts');
    const { processEquipItemIntent } = await import('../src/systems/inventory/equipment_slots.ts');
    const { processDnD35eDamage, resolveDnD35eMeleeAttack } = await import(
      '../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts'
    );
    const { executeDnD35eSpellCast } = await import('../src/rulesets/dnd35e/magic/spell_cast_resolver.ts');
    const { setDnD35EntityData, getDnD35EntityData } = await import('../src/rulesets/dnd35e/srd_registry.ts');
    const { ComponentType, toItemInstanceId } = await import('../src/types/components.types.ts');
    const { IntentType } = await import('../src/types/intents/intent.enum.ts');
    const { buildAnatomyEquipmentSlots } = await import('../src/systems/inventory/equipment_slots.ts');

    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    let state = buildGameState(campaign);

    // Spawn Fighter wielding Adamantine Greataxe next to a Steel Door (hardness 10 < 20)
    const [s1, attackerId] = createEntity(state);
    const [s2, axeId] = createEntity(s1);
    const [s3, doorId] = createEntity(s2);
    state = addComponent(s3, attackerId, { type: ComponentType.Actor, speed: 100 });
    state = addComponent(state, attackerId, { type: ComponentType.Position, x: 2, y: 2, z: 0 });
    state = addComponent(state, attackerId, {
      type: ComponentType.Fighter,
      hp: 50,
      maxHp: 50,
      attack: 10,
      defense: 10,
      xp: 0,
      level: 5
    });
    state = addComponent(state, attackerId, { type: ComponentType.Inventory, items: [axeId], baseCapacity: 20 });
    state = addComponent(state, attackerId, {
      type: ComponentType.Equipment,
      slots: buildAnatomyEquipmentSlots('humanoid_biped')
    });
    state = addComponent(state, axeId, {
      type: ComponentType.Item,
      itemId: 'adamantine_greataxe',
      instanceId: toItemInstanceId('ada_axe_1')
    });
    state = setDnD35EntityData(state, attackerId, {
      ...getDnD35EntityData(state, attackerId),
      abilityScores: {
        ...getDnD35EntityData(state, attackerId).abilityScores,
        str: { base: 20, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 }
      }
    });
    state = processEquipItemIntent(state, attackerId, 0).state;

    state = addComponent(state, doorId, { type: ComponentType.Position, x: 3, y: 2, z: 0 });
    state = addComponent(state, doorId, {
      type: ComponentType.Structural,
      materialTag: 'iron',
      hardness: 10,
      hp: 60,
      maxHp: 60,
      size: 'medium',
      isRuined: false
    });

    const smash = resolveDnD35eMeleeAttack(state, {
      type: IntentType.MeleeAttack,
      entityId: attackerId,
      defenderId: doorId
    });
    expect(smash.success).toBe(true);
    const doorAfter = getComponent(smash.state, doorId, ComponentType.Structural)!;
    // Adamantine Greataxe (1d12 + 7 STR = 8..19) would deal 0..9 if hardness 10 applied; with bypass it deals full 8..19 (>= 8)!
    expect(60 - doorAfter.hp).toBeGreaterThanOrEqual(8);

    // Physical-damage spell (Blade Barrier slashing) bypasses defender DR 15/-
    const [s4, casterId] = createEntity(smash.state);
    const [s5, targetId] = createEntity(s4);
    state = addComponent(s5, casterId, { type: ComponentType.Actor, speed: 100 });
    state = addComponent(state, casterId, { type: ComponentType.Position, x: 2, y: 3, z: 0 });
    state = addComponent(state, casterId, {
      type: ComponentType.Fighter,
      hp: 80,
      maxHp: 80,
      attack: 10,
      defense: 10,
      xp: 0,
      level: 11
    });
    state = setDnD35EntityData(state, casterId, {
      ...getDnD35EntityData(state, casterId),
      abilityScores: {
        ...getDnD35EntityData(state, casterId).abilityScores,
        wis: { base: 20, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 }
      },
      spellbooksByClass: {
        cleric: {
          classId: 'cleric',
          castingMode: 'prepared',
          governingAbility: 'wis',
          effectiveCasterLevel: 11,
          spellsPerDay: { '6': 2 },
          knownSpellIds: ['blade_barrier'],
          preparedSpellIds: ['blade_barrier'],
          preparedSlots: [{ slotId: 'c6_bb', spellLevel: 6, preparedSpellId: 'blade_barrier', expended: false }],
          spontaneousSlotsUsedByLevel: {}
        }
      }
    });
    state = addComponent(state, targetId, { type: ComponentType.Actor, speed: 100 });
    state = addComponent(state, targetId, { type: ComponentType.Position, x: 4, y: 3, z: 0 });
    state = addComponent(state, targetId, {
      type: ComponentType.Fighter,
      hp: 200,
      maxHp: 200,
      attack: 10,
      defense: 10,
      xp: 0,
      level: 10
    });
    state = setDnD35EntityData(state, targetId, {
      ...getDnD35EntityData(state, targetId),
      damageReduction: { amount: 50, bypassTags: [DR_BYPASS_KEY.None] }
    });

    const bbRes = executeDnD35eSpellCast(state, casterId, { x: 4, y: 3 }, {
      classId: 'cleric',
      spellId: 'blade_barrier',
      slotId: 'c6_bb',
      fixedSaveD20: 1
    });
    expect(bbRes.success).toBe(true);
    const dmgAfter = processDnD35eDamage(bbRes.state);
    const targetAfter = getComponent(dmgAfter, targetId, ComponentType.Fighter)!;
    // Even against DR 50/-, Blade Barrier (11d6 slashing spell) deals full damage (> 0, not negated by DR 50/-)!
    expect(200 - targetAfter.hp).toBeGreaterThan(0);
  }, 15000);
});
