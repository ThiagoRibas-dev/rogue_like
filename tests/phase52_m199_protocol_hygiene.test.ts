import { describe, expect, test } from 'bun:test';
import {
  CONSOLE_EFFECT_ID_PREFIX,
  CONSOLE_LANG_TAG,
  buildItemAbilityEffectId,
  buildPoolEffectId,
  isValidConsoleLangTag
} from '../src/constants/protocol_keys.constants.ts';
import { addComponent, createEntity, getComponent, removeEntity } from '../src/core/ecs.ts';
import { hydrateRaceAsArchetype } from '../src/rulesets/dnd35e/archetype/race_hydrator.ts';
import {
  applyCharacterCreationToPlayer,
  applyLevelUpToActor,
  type CharacterCreationDraft
} from '../src/rulesets/dnd35e/character_builder.ts';
import {
  DND35E_ALIGNMENT_TAG,
  DND35E_ARMOR_TAG,
  DND35E_CREATURE_TYPE_TAG,
  DND35E_FEATURE_TAG,
  DND35E_LOAD_TAG,
  DND35E_STATUS_TAG,
  DND35E_SUBTYPE_TAG,
  DND35E_TRAIT_TAG,
  DR_BYPASS_KEY,
  VALID_DND35E_ALIGNMENT_TAGS,
  VALID_DND35E_ARMOR_TAGS,
  VALID_DND35E_LOAD_TAGS,
  VALID_DND35E_TRAIT_TAGS,
  VALID_DR_BYPASS_KEYS,
  buildBypassTag,
  normalizeBypassTag
} from '../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { advanceMonsterByHitDice } from '../src/rulesets/dnd35e/creature_advancement.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../src/rulesets/dnd35e/srd_registry.ts';
import {
  applyCreatureTemplate,
  resolveTemplateHdMatrixEntry,
  syncAppliedTemplatesForTotalHd
} from '../src/rulesets/dnd35e/templates.ts';
import { getDnD35SystemContent } from '../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { ComponentType } from '../src/types/components.types.ts';
import type { EntityId, GameState } from '../src/types/game-state.types.ts';
import { buildGameState, loadCampaignFromDisk } from './helpers.ts';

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
