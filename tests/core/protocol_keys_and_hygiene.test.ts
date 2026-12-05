import type { ItemDefinition } from '../../src/types/campaign/item.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { describe, expect, test } from 'bun:test';
import { buildItemAbilityEffectId, buildPoolEffectId, buildSpeakCreatureTypeTag, CONSOLE_EFFECT_ID_PREFIX, parseItemAbilityEffectId, CONSOLE_LANG_TAG, isValidConsoleLangTag } from '../../src/constants/protocol_keys.constants.ts';
import { doesAttackBypassDR, mitigateIncomingDamage } from '../../src/rulesets/dnd35e/combat/damage_vitality.ts';
import { buildBypassTag, buildNaturalLimbMagicTag, buildNaturalLimbTag, DR_BYPASS_KEY, hasBypassTag, normalizeBypassTag, DND35E_ALIGNMENT_TAG, DND35E_ARMOR_TAG, DND35E_CREATURE_TYPE_TAG, DND35E_FEATURE_TAG, DND35E_LOAD_TAG, DND35E_STATUS_TAG, DND35E_SUBTYPE_TAG, DND35E_TRAIT_TAG, VALID_DND35E_ALIGNMENT_TAGS, VALID_DND35E_ARMOR_TAGS, VALID_DND35E_LOAD_TAGS, VALID_DND35E_TRAIT_TAGS, VALID_DR_BYPASS_KEYS } from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { applyMaterialPhysics } from '../../src/rulesets/dnd35e/equipment/special_materials.ts';
import { addComponent, createEntity, getComponent, removeEntity } from '../../src/core/ecs/ecs_core.ts';
import { hydrateRaceAsArchetype } from '../../src/rulesets/dnd35e/archetype/race_hydrator.ts';
import { applyCharacterCreationToPlayer, applyLevelUpToActor, type CharacterCreationDraft } from '../../src/rulesets/dnd35e/character_builder.ts';
import { advanceMonsterByHitDice } from '../../src/rulesets/dnd35e/creature_advancement.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { applyCreatureTemplate, resolveTemplateHdMatrixEntry, syncAppliedTemplatesForTotalHd } from '../../src/rulesets/dnd35e/templates.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { ComponentType } from '../../src/types/components.types.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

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
    const { buildGameState, loadCampaignFromDisk } = await import('../_helpers/fixtures.ts');
    const { addComponent, createEntity, getComponent } = await import('../../src/core/ecs/ecs_core.ts');
    const { processEquipItemIntent } = await import('../../src/systems/inventory/equipment_slots.ts');
    const { processDnD35eDamage, resolveDnD35eMeleeAttack } = await import('../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts'
    );
    const { executeDnD35eSpellCast } = await import('../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts');
    const { setDnD35EntityData, getDnD35EntityData } = await import('../../src/rulesets/dnd35e/srd_registry.ts');
    const { ComponentType, toItemInstanceId } = await import('../../src/types/components.types.ts');
    const { IntentType } = await import('../../src/types/intents/intent.enum.ts');
    const { buildAnatomyEquipmentSlots } = await import('../../src/systems/inventory/equipment_slots.ts');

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


const baseCampaign = loadCampaignFromDisk('dnd35e-crypt');

const BASE_FIGHTER_DRAFT: CharacterCreationDraft = {
  characterName: 'Phase 52 Fighter',
  raceId: 'human',
  classId: 'fighter',
  alignment: 'LG',
  abilityMethod: 'point_buy',
  pointBuyBudget: 32,
  baseAbilityScores: { str: 16, dex: 14, con: 14, int: 12, wis: 12, cha: 10 },
  selectedAcfs: [],
  domains: [],
  prohibitedSchools: [],
  skillRanks: { jump: 4, climb: 4, swim: 4 },
  selectedFeats: ['power_attack', 'cleave', 'weapon_focus:longsword'],
  knownSpells: [],
  equipmentMode: 'custom',
  customEquipmentItems: []
};

function createTestActor(
  stateIn: GameState,
  draft: CharacterCreationDraft
): { readonly state: GameState; readonly entityId: EntityId } {
  let state = stateIn;
  const existing = state.entities.find((e) => getComponent(state, e, ComponentType.Player) !== undefined);
  if (existing !== undefined) {
    state = removeEntity(state, existing);
  }
  const [s1, entityId] = createEntity(state);
  state = s1;
  state = addComponent(state, entityId, { type: ComponentType.Player });
  state = addComponent(state, entityId, { type: ComponentType.Actor, speed: 100 });
  state = addComponent(state, entityId, {
    type: ComponentType.Identity,
    name: draft.characterName,
    mannerisms: []
  });
  state = addComponent(state, entityId, {
    type: ComponentType.Name,
    name: draft.characterName,
    description: 'Phase 52 test actor'
  });
  state = addComponent(state, entityId, { type: ComponentType.Position, x: 2, y: 2, z: 0 });
  state = addComponent(state, entityId, {
    type: ComponentType.Faction,
    factionId: 'player'
  });
  state = addComponent(state, entityId, {
    type: ComponentType.Fighter,
    hp: 10,
    maxHp: 10,
    attack: 1,
    defense: 10,
    level: 1,
    xp: 0,
    xpGiven: 0
  });
  state = addComponent(state, entityId, { type: ComponentType.Inventory, items: [], baseCapacity: 30 });
  state = addComponent(state, entityId, { type: ComponentType.StatusEffects, activeEffects: [] });
  state = applyCharacterCreationToPlayer(state, entityId, draft);
  return { state, entityId };
}

describe('Phase 52 Milestone 199: Protocol Key Hygiene & HD-by-HD Matrix Progression', () => {
  test('1. Celestial and Fiendish templates define explicit 1..20 hdScalingByHd matrices with SRD DR 10/magic at 12+ HD', () => {
    const sysContent = getDnD35SystemContent(baseCampaign);
    expect(sysContent).toBeDefined();
    const celestial = sysContent!.templates['celestial'];
    const fiendish = sysContent!.templates['fiendish'];
    expect(celestial).toBeDefined();
    expect(fiendish).toBeDefined();

    // Fiendish must only add extraplanar subtype (not evil) per SRD
    expect(fiendish!.addSubtypes).toEqual(['extraplanar']);
    expect(celestial!.addSubtypes).toEqual(['extraplanar']);

    // Verify all 1..20 keys exist explicitly
    for (let hd = 1; hd <= 20; hd++) {
      const cEntry = celestial!.hdScalingByHd[String(hd)];
      const fEntry = fiendish!.hdScalingByHd[String(hd)];
      expect(cEntry).toBeDefined();
      expect(fEntry).toBeDefined();

      if (hd <= 3) {
        expect(cEntry!.damageReduction).toBeUndefined();
        expect(cEntry!.energyResistances).toEqual({ acid: 5, cold: 5, electricity: 5 });
        expect(fEntry!.damageReduction).toBeUndefined();
        expect(fEntry!.energyResistances).toEqual({ cold: 5, fire: 5 });
      } else if (hd <= 7) {
        expect(cEntry!.damageReduction).toEqual({ amount: 5, bypassTags: ['magic'] });
        expect(cEntry!.energyResistances).toEqual({ acid: 5, cold: 5, electricity: 5 });
        expect(cEntry!.crAdjustment).toBe(1);
        expect(fEntry!.damageReduction).toEqual({ amount: 5, bypassTags: ['magic'] });
        expect(fEntry!.energyResistances).toEqual({ cold: 5, fire: 5 });
        expect(fEntry!.crAdjustment).toBe(1);
      } else if (hd <= 11) {
        expect(cEntry!.damageReduction).toEqual({ amount: 5, bypassTags: ['magic'] });
        expect(cEntry!.energyResistances).toEqual({ acid: 10, cold: 10, electricity: 10 });
        expect(cEntry!.crAdjustment).toBe(2);
        expect(fEntry!.damageReduction).toEqual({ amount: 5, bypassTags: ['magic'] });
        expect(fEntry!.energyResistances).toEqual({ cold: 10, fire: 10 });
        expect(fEntry!.crAdjustment).toBe(2);
      } else {
        expect(cEntry!.damageReduction).toEqual({ amount: 10, bypassTags: ['magic'] });
        expect(cEntry!.energyResistances).toEqual({ acid: 10, cold: 10, electricity: 10 });
        expect(cEntry!.crAdjustment).toBe(2);
        expect(fEntry!.damageReduction).toEqual({ amount: 10, bypassTags: ['magic'] });
        expect(fEntry!.energyResistances).toEqual({ cold: 10, fire: 10 });
        expect(fEntry!.crAdjustment).toBe(2);
      }
    }

    // Fallback check for HD > 20 (e.g. 24 HD epic monster)
    const epicEntry = resolveTemplateHdMatrixEntry(fiendish!, 24);
    expect(epicEntry?.damageReduction).toEqual({ amount: 10, bypassTags: ['magic'] });
  });

  test('2. Live-pipeline syncAppliedTemplatesForTotalHd dynamically upgrades template DR and energy resistances across level-ups', () => {
    const sysContent = getDnD35SystemContent(baseCampaign)!;
    const celestial = sysContent.templates['celestial']!;
    let { state, entityId } = createTestActor(buildGameState(baseCampaign), BASE_FIGHTER_DRAFT);

    // Apply Celestial template at 1 HD
    const dndAt1 = applyCreatureTemplate(getDnD35EntityData(state, entityId)!, celestial, { sysContent });
    state = setDnD35EntityData(state, entityId, dndAt1);

    expect(dndAt1.damageReduction).toBeUndefined();
    expect(dndAt1.energyResistance).toEqual({ acid: 5, cold: 5, electricity: 5 });
    expect(dndAt1.spellResistance).toBe(6);

    // Level up through live pipeline from 1 -> 4 HD
    const levelFeats: Record<number, ReadonlyArray<string>> = {
      2: ['dodge'],
      3: ['toughness'],
      4: ['mobility']
    };
    for (let targetLvl = 2; targetLvl <= 4; targetLvl++) {
      const res = applyLevelUpToActor(state, entityId, {
        classId: 'fighter',
        hpMethod: 'average',
        addedSkillRanks: { jump: 1 },
        selectedFeats: levelFeats[targetLvl] ?? [],
        ...(targetLvl === 4 ? { abilityScoreIncrease: 'str' } : {})
      });
      expect(res.success).toBe(true);
      state = res.state;
    }

    const dndAt4 = getDnD35EntityData(state, entityId)!;
    expect(dndAt4.damageReduction).toEqual({ amount: 5, bypassTags: ['magic'] });
    expect(dndAt4.energyResistance).toEqual({ acid: 5, cold: 5, electricity: 5 });
    expect(dndAt4.spellResistance).toBe(9);

    // Simulate reaching 8 HD and syncing templates via SPOC
    const tracksAt8 = dndAt4.tracks.map((t, i) => (i === 0 ? { ...t, levels: 8 } : t));
    const dndAt8 = syncAppliedTemplatesForTotalHd({ ...dndAt4, tracks: tracksAt8 }, sysContent);
    expect(dndAt8.damageReduction).toEqual({ amount: 5, bypassTags: ['magic'] });
    expect(dndAt8.energyResistance).toEqual({ acid: 10, cold: 10, electricity: 10 });
    expect(dndAt8.spellResistance).toBe(13);

    // Simulate reaching 12 HD and syncing templates via SPOC -> unlocks DR 10/magic
    const tracksAt12 = dndAt4.tracks.map((t, i) => (i === 0 ? { ...t, levels: 12 } : t));
    const dndAt12 = syncAppliedTemplatesForTotalHd({ ...dndAt4, tracks: tracksAt12 }, sysContent);
    expect(dndAt12.damageReduction).toEqual({ amount: 10, bypassTags: ['magic'] });
    expect(dndAt12.energyResistance).toEqual({ acid: 10, cold: 10, electricity: 10 });
    expect(dndAt12.spellResistance).toBe(17);
  });

  test('3. Monster advancement uses explicit advancementByHd matrices for Wolf, Ogre, and Owlbear', () => {
    const sysContent = getDnD35SystemContent(baseCampaign)!;

    // Wolf (base 2 HD Medium -> 3 HD Medium -> 4..6 HD Large)
    const wolfArch = hydrateRaceAsArchetype(
      sysContent as unknown as Record<string, unknown>,
      sysContent.races['wolf']!
    );
    const wolf3 = advanceMonsterByHitDice(wolfArch, 3);
    expect(wolf3.sizeCategory).toBe('medium');
    const wolf4 = advanceMonsterByHitDice(wolfArch, 4);
    expect(wolf4.sizeCategory).toBe('large');
    const wolf6 = advanceMonsterByHitDice(wolfArch, 6);
    expect(wolf6.sizeCategory).toBe('large');

    // Ogre (base 4 HD Large -> 5..7 HD Large -> 8..12 HD Huge)
    const ogreArch = hydrateRaceAsArchetype(
      sysContent as unknown as Record<string, unknown>,
      sysContent.races['ogre']!
    );
    const ogre6 = advanceMonsterByHitDice(ogreArch, 6);
    expect(ogre6.sizeCategory).toBe('large');
    const ogre8 = advanceMonsterByHitDice(ogreArch, 8);
    expect(ogre8.sizeCategory).toBe('huge');
    const ogre12 = advanceMonsterByHitDice(ogreArch, 12);
    expect(ogre12.sizeCategory).toBe('huge');

    // Owlbear (base 5 HD Large -> 6..8 HD Large -> 9..15 HD Huge)
    const owlbearArch = hydrateRaceAsArchetype(
      sysContent as unknown as Record<string, unknown>,
      sysContent.races['owlbear']!
    );
    const owlbear7 = advanceMonsterByHitDice(owlbearArch, 7);
    expect(owlbear7.sizeCategory).toBe('large');
    const owlbear9 = advanceMonsterByHitDice(owlbearArch, 9);
    expect(owlbear9.sizeCategory).toBe('huge');
    const owlbear15 = advanceMonsterByHitDice(owlbearArch, 15);
    expect(owlbear15.sizeCategory).toBe('huge');
  });

  test('4. Canonical protocol key registries and helper builders maintain strict parity', () => {
    expect(VALID_DR_BYPASS_KEYS.has(DR_BYPASS_KEY.Magic)).toBe(true);
    expect(VALID_DR_BYPASS_KEYS.has(DR_BYPASS_KEY.ColdIron)).toBe(true);
    expect(normalizeBypassTag(buildBypassTag(DR_BYPASS_KEY.Adamantine))).toBe('adamantine');

    expect(VALID_DND35E_ARMOR_TAGS.has(DND35E_ARMOR_TAG.Heavy)).toBe(true);
    expect(VALID_DND35E_ARMOR_TAGS.has('armor:restful')).toBe(false);
    expect(VALID_DND35E_LOAD_TAGS.has(DND35E_LOAD_TAG.Heavy)).toBe(true);
    expect(VALID_DND35E_ALIGNMENT_TAGS.has(DND35E_ALIGNMENT_TAG.Evil)).toBe(true);
    expect(VALID_DND35E_TRAIT_TAGS.has(DND35E_TRAIT_TAG.ConstructBonusHp)).toBe(true);
    expect(VALID_DND35E_TRAIT_TAGS.has(DND35E_TRAIT_TAG.SingleActionsOnly)).toBe(true);
    expect(VALID_DND35E_TRAIT_TAGS.has(DND35E_TRAIT_TAG.Pounce)).toBe(true);

    expect(DND35E_CREATURE_TYPE_TAG.Undead).toBe('type:undead');
    expect(DND35E_SUBTYPE_TAG.Incorporeal).toBe('subtype:incorporeal');
    expect(DND35E_FEATURE_TAG.UncannyDodge).toBe('feature:uncanny_dodge');
    expect(DND35E_STATUS_TAG.WhirlingFrenzyActive).toBe('status:whirling_frenzy_active');

    expect(isValidConsoleLangTag(CONSOLE_LANG_TAG.SpeakAll)).toBe(true);
    expect(isValidConsoleLangTag(`${CONSOLE_LANG_TAG.SpeakCreatureTypePrefix}animal`)).toBe(true);
    expect(isValidConsoleLangTag('lang:invalid_protocol')).toBe(false);

    expect(buildPoolEffectId('turn_undead')).toBe(`${CONSOLE_EFFECT_ID_PREFIX.Pool}turn_undead`);
    expect(buildItemAbilityEffectId(42, 'heal')).toBe(`${CONSOLE_EFFECT_ID_PREFIX.ItemAbility}42:heal`);
  });
});
