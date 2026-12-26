import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { computeLevelUpFeatSlots, isFeatAllowedInSlot } from '../../src/rulesets/dnd35e/builder/builder_feats.ts';
import { applyCharacterCreationToPlayer } from '../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { applyLevelUpToActor } from '../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import { buildPrerequisiteContextForActor } from '../../src/rulesets/dnd35e/builder/builder_prereq_context.ts';
import { validateCharacterCreationStep } from '../../src/rulesets/dnd35e/builder/builder_validation.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { DND35E_RULE_KEY } from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { resolveFeatEffectBundle } from '../../src/rulesets/dnd35e/effect_bundle.ts';
import { collectEquippedArcaneSpellFailure } from '../../src/rulesets/dnd35e/magic/spell_cast_helpers.ts';
import { executeDnD35eSpellCast } from '../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { computeClassLevelSlotSummaries } from '../../src/rulesets/dnd35e/magic/spellbook_slots.ts';
import { evaluatePrerequisiteAST } from '../../src/rulesets/dnd35e/prerequisites.ts';
import { getDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { processEquipItemIntent } from '../../src/systems/inventory/equipment_slots.ts';
import {
  ComponentType,
  type FighterComponent,
  type InventoryComponent,
  toItemInstanceId
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const campaign = loadCampaignFromDisk('dnd35e-crypt');
const sys = getDnD35SystemContent(campaign)!;

function equipItemById(state: GameState, actorId: EntityId, itemId: string): GameState {
  const [s1, itemEnt] = createEntity(state);
  let s = addComponent(s1, itemEnt, {
    type: ComponentType.Item,
    itemId,
    instanceId: toItemInstanceId(`${itemId}_${itemEnt}`)
  });
  const inv = getComponent(s, actorId, ComponentType.Inventory) as InventoryComponent;
  const idx = inv.items.length;
  s = addComponent(s, actorId, { ...inv, items: [...inv.items, itemEnt] });
  const res = processEquipItemIntent(s, actorId, idx);
  expect(res.success).toBe(true);
  return res.state;
}

const BASE_11 = [
  'archivist',
  'beguiler',
  'duskblade',
  'favoredsoul',
  'incarnate',
  'jesterbase',
  'mystic',
  'soulborn',
  'swordsage',
  'warblade',
  'warmage'
] as const;

describe('Wave 222C-3 — 11 Base Classes Live Pipeline', () => {
  test('All 11 base class definitions load cleanly from DND35E_SYSTEM_CONTENT_FILES', () => {
    for (const id of BASE_11) {
      const cls = sys.classes[id];
      expect(cls).toBeDefined();
      expect(cls?.isPrestige).toBe(false);
      expect(cls?.progression.length).toBe(20);
    }
  });

  test('Archivist uses HoH RAW Int (save DC / max level) and Wis (bonus slots/day) and distinct Lore Mastery levels', () => {
    const { state: s0, playerId } = buildOpenArenaState(campaign);
    let state = applyCharacterCreationToPlayer(s0, playerId, {
      raceId: 'human',
      classId: 'archivist',
      alignment: 'LN',
      abilityMethod: 'point_buy',
      pointBuyBudget: 40,
      baseAbilityScores: { str: 10, dex: 10, con: 10, int: 18, wis: 12, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [],
      knownSpells: []
    });

    const dnd1 = getDnD35EntityData(state, playerId)!;
    const book1 = dnd1.spellbooksByClass?.['archivist']!;
    expect(book1.governingAbility).toBe('int');
    expect(book1.bonusSlotsAbility).toBe('wis');
    expect(dnd1.feats).toContain('scribe_scroll');
    expect(sys.classes.archivist?.spellListAliasIds).toContain('cleric');

    const summaries1 = computeClassLevelSlotSummaries(book1, dnd1, dnd1.abilityScores, sys);
    const lvl1 = summaries1.find((s) => s.spellLevel === 1)!;
    // Int 18 (+4) sets save DC = 10 + 1 + 4 = 15; Wis 12 (+1) grants +1 Lv1 bonus slot (base 2 + 1 = 3)
    expect(lvl1.saveDc).toBe(15);
    expect(lvl1.totalSlots).toBe(3);

    // Advance to Archivist 7 -> casts 4th-level spells via Int 18, gets 0 Wis-12 bonus 2nd/3rd/4th slots,
    // and gains both lore_mastery (Lv2) and lore_mastery_2 (Lv7) without deduplication.
    for (let lvl = 2; lvl <= 7; lvl++) {
      state = applyLevelUpToActor(state, playerId, {
        classId: 'archivist',
        hpMethod: 'average',
        addedSkillRanks: {},
        selectedFeats: []
      }).state;
    }
    const dnd7 = getDnD35EntityData(state, playerId)!;
    const book7 = dnd7.spellbooksByClass?.['archivist']!;
    const summaries7 = computeClassLevelSlotSummaries(book7, dnd7, dnd7.abilityScores, sys);
    const lvl4 = summaries7.find((s) => s.spellLevel === 4)!;
    // Int 18 would grant +1 4th-level slot, but Wis 12 grants 0 -> base 2 + 0 = 2; DC = 10 + 4 + 4 = 18
    expect(lvl4.totalSlots).toBe(2);
    expect(lvl4.saveDc).toBe(18);

    const dag7 = evaluateDnD35eEntityDAG(state, playerId)!;
    expect(dag7.statModifiers.some((m) => m.targetStat === 'skill:decipher_script' && m.value === 2)).toBe(true);
    expect(dag7.statModifiers.some((m) => m.targetStat === 'skill:knowledge_arcana' && m.value === 2)).toBe(true);
  });

  test('Beguiler & Warmage use spontaneous_full_list + Advanced Learning persistence, Armored Mage (excluding Tower Shield), and live Warmage Edge', () => {
    const { state: s0, playerId: begId } = buildOpenArenaState(campaign);
    let begState = applyCharacterCreationToPlayer(s0, begId, {
      raceId: 'human',
      classId: 'beguiler',
      alignment: 'CN',
      abilityMethod: 'point_buy',
      pointBuyBudget: 40,
      baseAbilityScores: { str: 10, dex: 14, con: 12, int: 16, wis: 10, cha: 12 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [],
      knownSpells: []
    });

    // Level to Beguiler 3 adding off-list Advanced Learning spell ('shield') and verify persistence at Lv4
    begState = applyLevelUpToActor(begState, begId, {
      classId: 'beguiler',
      hpMethod: 'average',
      addedSkillRanks: {},
      selectedFeats: []
    }).state;
    begState = applyLevelUpToActor(begState, begId, {
      classId: 'beguiler',
      hpMethod: 'average',
      addedSkillRanks: {},
      selectedFeats: [],
      learnedSpells: ['shield']
    }).state;
    begState = applyLevelUpToActor(begState, begId, {
      classId: 'beguiler',
      hpMethod: 'average',
      addedSkillRanks: {},
      selectedFeats: []
    }).state;

    const begBook = getDnD35EntityData(begState, begId)!.spellbooksByClass?.['beguiler']!;
    expect(begBook.knownSpellIds.length).toBeGreaterThan(10);
    expect(begBook.knownSpellIds).toContain('shield');

    // Armored Mage (light): leather_armor = 0% ASF, tower_shield = 50% ASF (never exempted)
    begState = equipItemById(begState, begId, 'leather_armor');
    const begDagLight = evaluateDnD35eEntityDAG(begState, begId)!;
    expect(begDagLight.ruleOverrides.some((r) => r.ruleKey === DND35E_RULE_KEY.IgnoreAsfLightArmor && r.value === true)).toBe(
      true
    );
    expect(collectEquippedArcaneSpellFailure(begState, begId, begDagLight.ruleOverrides)).toBe(0);

    begState = equipItemById(begState, begId, 'tower_shield');
    const begDagTower = evaluateDnD35eEntityDAG(begState, begId)!;
    expect(collectEquippedArcaneSpellFailure(begState, begId, begDagTower.ruleOverrides)).toBeGreaterThanOrEqual(50);

    // Live Warmage Edge cast: +Int (+4 with Int 18) applied once on HP-damaging spell (magic_missile 1d4+1 + 4 = 6..9)
    const { state: s1, playerId: wmId } = buildOpenArenaState(campaign);
    let wmState = applyCharacterCreationToPlayer(s1, wmId, {
      raceId: 'human',
      classId: 'warmage',
      alignment: 'NG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 44,
      baseAbilityScores: { str: 10, dex: 12, con: 12, int: 18, wis: 10, cha: 16 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [],
      knownSpells: []
    });
    const wmBook = getDnD35EntityData(wmState, wmId)!.spellbooksByClass?.['warmage']!;
    expect(wmBook.knownSpellIds).toContain('magic_missile');

    const enemyTemplateId = Object.keys(campaign.entities).find((id) => id !== 'player')!;
    const [sEnemy, targetId] = spawnEntity(wmState, enemyTemplateId, 7, 5);
    wmState = sEnemy;
    const hpBefore = (getComponent(wmState, targetId, ComponentType.Fighter) as FighterComponent).hp;

    const castRes = executeDnD35eSpellCast(
      wmState,
      wmId,
      { x: 7, y: 5 },
      { spellId: 'magic_missile', classId: 'warmage', spellLevel: 1 }
    );
    expect(castRes.success).toBe(true);
    const hpAfter = (getComponent(castRes.state, targetId, ComponentType.Fighter) as FighterComponent).hp;
    const dmgDealt = hpBefore - hpAfter;
    // 1d4+1 (2..5) + Warmage Edge (+4 Int) = 6..9 (strictly > max 5 without Warmage Edge!)
    expect(dmgDealt).toBeGreaterThanOrEqual(6);
    expect(dmgDealt).toBeLessThanOrEqual(9);
  });

  test('Duskblade Armored Mage waives medium armor & heavy shield ASF but NEVER waives Tower Shield ASF', () => {
    const { state: s0, playerId } = buildOpenArenaState(campaign);
    let state = applyCharacterCreationToPlayer(s0, playerId, {
      raceId: 'human',
      classId: 'duskblade',
      alignment: 'CG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 40,
      baseAbilityScores: { str: 14, dex: 12, con: 14, int: 16, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [],
      knownSpells: []
    });

    for (let lvl = 2; lvl <= 7; lvl++) {
      state = applyLevelUpToActor(state, playerId, {
        classId: 'duskblade',
        hpMethod: 'average',
        addedSkillRanks: {},
        selectedFeats: []
      }).state;
    }

    state = equipItemById(state, playerId, 'breastplate');
    state = equipItemById(state, playerId, 'heavy_steel_shield');
    const dagHeavy = evaluateDnD35eEntityDAG(state, playerId)!;
    expect(dagHeavy.ruleOverrides.some((r) => r.ruleKey === DND35E_RULE_KEY.IgnoreAsfMediumArmor)).toBe(true);
    expect(dagHeavy.ruleOverrides.some((r) => r.ruleKey === DND35E_RULE_KEY.IgnoreAsfHeavyShield)).toBe(true);
    expect(collectEquippedArcaneSpellFailure(state, playerId, dagHeavy.ruleOverrides)).toBe(0);

    // Equipping Tower Shield MUST still incur 50% ASF even with IgnoreAsfHeavyShield
    const towerState = equipItemById(state, playerId, 'tower_shield');
    const dagTower = evaluateDnD35eEntityDAG(towerState, playerId)!;
    expect(collectEquippedArcaneSpellFailure(towerState, playerId, dagTower.ruleOverrides)).toBe(50);

    expect(sys.classes.duskblade?.featureDetails.arcane_channeling?.channelSpellProfile?.dischargeMode).toBe('next_hit');
    expect(sys.classes.duskblade?.featureDetails.arcane_channeling_full_attack?.channelSpellProfile?.dischargeMode).toBe(
      'all_hits_this_round'
    );
  });

  test('Favored Soul splits Cha (bonus slots) and Wis (save DC); Mystic adds domain spells to known', () => {
    const { state: s0, playerId: fsId } = buildOpenArenaState(campaign);
    const fsState = applyCharacterCreationToPlayer(s0, fsId, {
      raceId: 'human',
      classId: 'favoredsoul',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 40,
      baseAbilityScores: { str: 12, dex: 10, con: 12, int: 10, wis: 12, cha: 18 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [],
      knownSpells: ['command']
    });
    const fsDnd = getDnD35EntityData(fsState, fsId)!;
    const fsBook = fsDnd.spellbooksByClass?.['favoredsoul']!;
    expect(fsBook.governingAbility).toBe('cha');
    expect(fsBook.saveDcAbility).toBe('wis');
    const fsSum = computeClassLevelSlotSummaries(fsBook, fsDnd, fsDnd.abilityScores, sys);
    const fsLvl1 = fsSum.find((s) => s.spellLevel === 1)!;
    // Cha 18 grants +1 Lv1 bonus slot (base 3 + 1 = 4); Wis 12 (+1) drives Save DC = 10 + 1 + 1 = 12 (NOT 15!)
    expect(fsLvl1.totalSlots).toBe(4);
    expect(fsLvl1.saveDc).toBe(12);

    const { state: s1, playerId: mId } = buildOpenArenaState(campaign);
    const mState = applyCharacterCreationToPlayer(s1, mId, {
      raceId: 'human',
      classId: 'mystic',
      alignment: 'NG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 40,
      baseAbilityScores: { str: 10, dex: 10, con: 12, int: 10, wis: 16, cha: 12 },
      selectedAcfs: [],
      domains: ['healing'],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [],
      knownSpells: []
    });
    const mBook = getDnD35EntityData(mState, mId)!.spellbooksByClass?.['mystic']!;
    expect(sys.classes.mystic?.addsDomainSpellsToKnown).toBe(true);
    expect(mBook.knownSpellIds).toContain('cure_light_wounds');
  });

  test('Incarnate/Soulborn alignment gates & Incarnum bonus feats, Warblade Weapon Aptitude & targeted feat {target} tags', () => {
    const baseDraft = {
      raceId: 'human',
      abilityMethod: 'point_buy' as const,
      pointBuyBudget: 32,
      baseAbilityScores: { str: 14, dex: 12, con: 14, int: 12, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [],
      knownSpells: []
    };

    // Incarnate rejects LG, accepts NG; Soulborn rejects N, accepts LG
    expect(validateCharacterCreationStep({ ...baseDraft, classId: 'incarnate', alignment: 'LG' }, 'class', sys).valid).toBe(
      false
    );
    expect(validateCharacterCreationStep({ ...baseDraft, classId: 'incarnate', alignment: 'NG' }, 'class', sys).valid).toBe(
      true
    );
    expect(validateCharacterCreationStep({ ...baseDraft, classId: 'soulborn', alignment: 'N' }, 'class', sys).valid).toBe(
      false
    );
    expect(validateCharacterCreationStep({ ...baseDraft, classId: 'soulborn', alignment: 'LG' }, 'class', sys).valid).toBe(
      true
    );

    // Soulborn Lv3 bonus Incarnum feat slot filters to incarnum category & enforces prerequisites
    const { state: sb0, playerId: sbId } = buildOpenArenaState(campaign);
    let sbState = applyCharacterCreationToPlayer(sb0, sbId, {
      ...baseDraft,
      classId: 'soulborn',
      alignment: 'LG'
    });
    sbState = applyLevelUpToActor(sbState, sbId, {
      classId: 'soulborn',
      hpMethod: 'average',
      addedSkillRanks: {},
      selectedFeats: []
    }).state;
    const sbLv3Slots = computeLevelUpFeatSlots(sys.classes.soulborn, 3, 3, [], 0, { featRegistry: sys.feats });
    const incSlot = sbLv3Slots.find((s) => s.allowedFeatCategories?.includes('incarnum'));
    expect(incSlot).toBeDefined();
    expect(incSlot?.ignorePrerequisites).toBe(false);
    expect(isFeatAllowedInSlot(sys.feats.azure_toughness!, incSlot!)).toBe(true);
    expect(isFeatAllowedInSlot(sys.feats.power_attack!, incSlot!)).toBe(false);

    // Warblade Lv6 has Weapon Aptitude effective fighter level = 6 - 2 = 4 -> qualifies for Weapon Specialization
    const { state: s0, playerId: wbId } = buildOpenArenaState(campaign);
    let wbState = applyCharacterCreationToPlayer(s0, wbId, {
      ...baseDraft,
      classId: 'warblade',
      alignment: 'CN',
      selectedFeats: ['weapon_focus:longsword']
    });
    for (let lvl = 2; lvl <= 6; lvl++) {
      wbState = applyLevelUpToActor(wbState, wbId, {
        classId: 'warblade',
        hpMethod: 'average',
        addedSkillRanks: {},
        selectedFeats: []
      }).state;
    }
    const wbDnd = getDnD35EntityData(wbState, wbId)!;
    const wbCtx = buildPrerequisiteContextForActor(wbDnd, sys.classes, sys);
    expect(wbCtx.classLevels['fighter']).toBe(4);
    expect(evaluatePrerequisiteAST(sys.feats.weapon_specialization!.prerequisites!, { ...wbCtx, selectedTargetId: 'longsword' })).toBe(
      true
    );

    // Warblade Lv5 bonus feat slot enforces prerequisites (bonusFeatPoolIgnorePrerequisites: false)
    const wbLv5Slots = computeLevelUpFeatSlots(sys.classes.warblade, 5, 5, [], 0, { featRegistry: sys.feats });
    const wbBonusSlot = wbLv5Slots.find((s) => s.allowedFeatIds?.includes('ironheart_aura'));
    expect(wbBonusSlot?.ignorePrerequisites).toBe(false);

    // Targeted feat {target} interpolation in resolveFeatEffectBundle
    const pdrBundle = resolveFeatEffectBundle(sys.feats.penetrate_damage_reduction!, 'adamantine');
    expect(pdrBundle.grantedTags).toContain('weapon_bypass:adamantine');
    const bmBundle = resolveFeatEffectBundle(sys.feats.blade_meditation!, 'iron_heart');
    expect(bmBundle.grantedTags).toContain('feat:blade_meditation:iron_heart');
    const untargetedPdr = resolveFeatEffectBundle(sys.feats.penetrate_damage_reduction!);
    expect(untargetedPdr.grantedTags.some((t) => t.includes('{target}'))).toBe(false);
  });
});
