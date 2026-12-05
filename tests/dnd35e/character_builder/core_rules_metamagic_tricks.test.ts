import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../../src/core/ecs/ecs_core.ts';
import { refreshResourcePools } from '../../../src/core/ecs/ecs_lifecycle.ts';
import { buildGameState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';
import {
  applyLevelUpToActor,
  type LevelUpChoice,
  validateLevelUpStep
} from '../../../src/rulesets/dnd35e/character_builder.ts';
import { evaluateDnD35eEntityDAG } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { resolveEquippedWeaponProfile } from '../../../src/rulesets/dnd35e/equipment_physics.ts';
import { syncActorResourcePoolsComponent } from '../../../src/rulesets/dnd35e/level_ledger.ts';
import { applyEightHourRestToActor } from '../../../src/rulesets/dnd35e/magic/rest_recovery.ts';
import { parseSpellDurationTurns } from '../../../src/rulesets/dnd35e/magic/spell_duration.ts';
import {
  planMetamagicSubstitutions,
  summarizeMetamagic,
  validateMetamagicForSpell
} from '../../../src/rulesets/dnd35e/magic/spell_cast_helpers.ts';
import { executeDnD35eSpellCast } from '../../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { resolveSpellEffectiveCasterLevel } from '../../../src/rulesets/dnd35e/magic/spell_modifiers.ts';
import { computeClassLevelSlotSummaries } from '../../../src/rulesets/dnd35e/magic/spellbook_slots.ts';
import { resolveTypedModifiersWithBreakdown } from '../../../src/rulesets/dnd35e/modifiers.ts';
import {
  computeActionPointDieCount,
  computeActionPointPoolMax,
  rollActionPointBonus
} from '../../../src/rulesets/dnd35e/progression/action_points.ts';
import { evaluateAndRecordMonsterLore } from '../../../src/rulesets/dnd35e/skills/monster_lore_tracker.ts';
import {
  getDnD35EntityData,
  getDnD35Template,
  resolveDnD35eRulesetOptions,
  setDnD35EntityData
} from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { applyCreatureTemplate } from '../../../src/rulesets/dnd35e/templates.ts';
import type {
  DnD35ClassSpellbookState,
  DnD35EntityData,
  StatModifier
} from '../../../src/rulesets/dnd35e/types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import {
  ComponentType,
  type PositionComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent
} from '../../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../../src/types/game-state.types.ts';
import { getTurnsPerDay } from '../../../src/utils/duration.ts';

function spawnTestActor(
  state: GameState,
  options: {
    readonly x: number;
    readonly y: number;
    readonly hp?: number;
    readonly dndData?: Partial<DnD35EntityData>;
    readonly alignment?: DnD35EntityData['alignment'];
    readonly factionId?: string;
    readonly name?: string;
  }
): { readonly state: GameState; readonly id: EntityId } {
  let nextState = state;
  let id: EntityId;
  [nextState, id] = createEntity(nextState);
  const baseData = getDnD35EntityData(nextState, id);
  const mergedData: DnD35EntityData = {
    ...baseData,
    ...options.dndData,
    ...(options.alignment !== undefined ? { alignment: options.alignment } : {})
  };
  const hp = options.hp ?? 100;
  nextState = addComponent(nextState, id, { type: ComponentType.Actor, speed: 100 });
  nextState = addComponent(nextState, id, { type: ComponentType.Position, x: options.x, y: options.y, z: 0 });
  nextState = addComponent(nextState, id, {
    type: ComponentType.Fighter,
    hp,
    maxHp: hp,
    attack: 10,
    defense: 10,
    xp: 0,
    level: 20
  });
  nextState = addComponent(nextState, id, {
    type: ComponentType.Identity,
    name: options.name ?? 'Test Actor',
    description: 'Phase A fixture'
  });
  nextState = addComponent(nextState, id, {
    type: ComponentType.Faction,
    factionId: options.factionId ?? 'neutral'
  });
  nextState = addComponent(nextState, id, { type: ComponentType.Inventory, items: [], baseCapacity: 20 });
  nextState = addComponent(nextState, id, { type: ComponentType.Equipment, slots: [] });
  nextState = setDnD35EntityData(nextState, id, mergedData);
  return { state: nextState, id };
}

describe('Phase 51 — Phase A (M193): Bugfixes, Exalted/Perfection, Metamagic, Reserve Formulas, AP & Skill Tricks', () => {
  test('Bugfixes 1 & 2: Sun domain grants sunbeam at 7th level; Celestial template omits good subtype & scales DR 5/10 accurately', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;

    expect(sys.domains['sun']?.domainSpells['7']).toBe('sunbeam');
    expect(sys.spells['sunbeam']).toBeDefined();
    expect(sys.spells['lesser_restoration']).toBeDefined();

    const baseData = getDnD35EntityData(buildGameState(campaign), 1 as EntityId);
    const celestialTpl = getDnD35Template(sys, 'celestial')!;
    expect(celestialTpl.addSubtypes).toEqual(['extraplanar']);

    const hd8 = applyCreatureTemplate(
      {
        ...baseData,
        creatureType: 'animal',
        alignment: 'NG',
        tracks: [{ ...baseData.tracks[0]!, levels: 8 }]
      },
      celestialTpl
    );
    expect(hd8.subtypes).not.toContain('good');
    expect(hd8.damageReduction?.amount).toBe(5);
    expect(hd8.energyResistance['cold']).toBe(10);

    const hd12 = applyCreatureTemplate(
      {
        ...baseData,
        creatureType: 'animal',
        alignment: 'NG',
        tracks: [{ ...baseData.tracks[0]!, levels: 12 }]
      },
      celestialTpl
    );
    expect(hd12.damageReduction?.amount).toBe(10);
    expect(hd12.energyResistance['electricity']).toBe(10);
  }, 15000);

  test('Bugfix 3: Keen enhancement enforces requiredDamageTypes (slashing/piercing allowed, bludgeoning rejected)', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const state0 = buildGameState(campaign);
    const sys = getDnD35SystemContent(campaign)!;
    expect(sys.itemEnhancements['keen']?.requiredDamageTypes).toEqual(['piercing', 'slashing']);

    const spawned = spawnTestActor(state0, { x: 2, y: 2 });
    let state = spawned.state;

    let keenSwordId: EntityId;
    [state, keenSwordId] = createEntity(state);
    state = addComponent(state, keenSwordId, {
      type: ComponentType.Item,
      itemId: 'longsword',
      instanceId: 'keen_longsword_inst' as never,
      enhancementBonus: 1,
      enhancements: ['keen']
    });

    let keenMaceId: EntityId;
    [state, keenMaceId] = createEntity(state);
    state = addComponent(state, keenMaceId, {
      type: ComponentType.Item,
      itemId: 'light_mace',
      instanceId: 'keen_mace_inst' as never,
      enhancementBonus: 1,
      enhancements: ['keen']
    });

    state = addComponent(state, spawned.id, {
      type: ComponentType.Equipment,
      slots: [{ id: 'main_hand', slotType: 'main_hand', equippedItem: keenSwordId, limbGroupId: 'hand_main' }]
    });
    const swordProfile = resolveEquippedWeaponProfile(state, spawned.id, 'main_hand');
    expect(swordProfile.critThreatMin).toBe(17);

    state = addComponent(state, spawned.id, {
      type: ComponentType.Equipment,
      slots: [{ id: 'main_hand', slotType: 'main_hand', equippedItem: keenMaceId, limbGroupId: 'hand_main' }]
    });
    const maceProfile = resolveEquippedWeaponProfile(state, spawned.id, 'main_hand');
    expect(maceProfile.critThreatMin).toBe(20);
  });

  test('Bugfixes 4, 5 & 7: Divine Power War 4 + temp HP, Sunbeam/Lesser Restoration, Holy Word 4-tier ladder & PrC slot lookup', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    let state = buildGameState(campaign);
    const sys = getDnD35SystemContent(campaign)!;

    expect(sys.spells['divine_power']?.levelByDomain['war']).toBe(4);

    // Bug #7: Cleric 4 with Prestige Class advancement to effectiveCasterLevel 17 gets up to 9th-level Cleric slots
    const casterSpawn = spawnTestActor(state, {
      x: 5,
      y: 5,
      alignment: 'NG',
      factionId: 'player',
      dndData: {
        tracks: [
          {
            trackId: 'cleric',
            levels: 4,
            hitDieSides: 8,
            babCurve: 'three_quarters',
            fortCurve: 'good',
            refCurve: 'poor',
            willCurve: 'good',
            skillPointsPerLevel: 2,
            trackCategory: 'pc'
          },
          {
            trackId: 'ordained_champion_stub',
            levels: 13,
            hitDieSides: 8,
            babCurve: 'full',
            fortCurve: 'good',
            refCurve: 'poor',
            willCurve: 'good',
            skillPointsPerLevel: 2,
            trackCategory: 'prestige'
          }
        ],
        domains: ['war', 'sun'],
        abilityScores: {
          str: { base: 14, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          dex: { base: 12, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          con: { base: 14, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          int: { base: 12, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          wis: { base: 28, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          cha: { base: 18, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 }
        },
        spellbooksByClass: {
          cleric: {
            classId: 'cleric',
            castingMode: 'prepared',
            castingTradition: 'divine',
            spellAcquisitionMode: 'prayerbook_full_list',
            governingAbility: 'wis',
            effectiveCasterLevel: 17,
            maxCastableSpellLevel: 9,
            knownSpellIds: ['divine_power', 'holy_word', 'lesser_restoration', 'sunbeam'],
            preparedSpellIds: ['divine_power', 'holy_word', 'lesser_restoration', 'sunbeam'],
            spellsPerDay: { '0': 6, '1': 5, '2': 5, '3': 5, '4': 4, '5': 4, '6': 4, '7': 3, '8': 3, '9': 2 },
            preparedSlots: [
              { slotId: 's4', spellLevel: 4, slotKind: 'general', preparedSpellId: 'divine_power', expended: false },
              { slotId: 's7', spellLevel: 7, slotKind: 'general', preparedSpellId: 'holy_word', expended: false },
              {
                slotId: 's2',
                spellLevel: 2,
                slotKind: 'general',
                preparedSpellId: 'lesser_restoration',
                expended: false
              },
              { slotId: 'd7', spellLevel: 7, slotKind: 'domain', preparedSpellId: 'sunbeam', expended: false }
            ]
          }
        }
      }
    });
    state = casterSpawn.state;
    const casterDnd = getDnD35EntityData(state, casterSpawn.id);
    const summaries = computeClassLevelSlotSummaries(
      casterDnd.spellbooksByClass!['cleric']!,
      casterDnd,
      casterDnd.abilityScores,
      sys
    );
    expect(summaries.find((s) => s.spellLevel === 9)?.canCast).toBe(true);
    expect(summaries.find((s) => s.spellLevel === 9)?.baseSlots).toBe(1);

    // Divine Power grants +CL (17) temporary HP
    const dpRes = executeDnD35eSpellCast(state, casterSpawn.id, { x: 5, y: 5 }, {
      classId: 'cleric',
      spellId: 'divine_power',
      slotId: 's4'
    });
    expect(dpRes.success).toBe(true);
    state = dpRes.state;
    expect(getDnD35EntityData(state, casterSpawn.id).tempHp).toBe(17);

    // Holy Word 4-tier ladder: HD 17 deafened, HD 16 blinded, HD 12 paralyzed, HD 7 killed; NG ally untouched
    const makeHdEnemy = (x: number, y: number, hd: number, align: DnD35EntityData['alignment'] = 'CE'): EntityId => {
      const res = spawnTestActor(state, {
        x,
        y,
        alignment: align,
        factionId: align === 'NG' ? 'player' : 'monsters',
        dndData: {
          tracks: [
            {
              trackId: 'creature',
              levels: hd,
              hitDieSides: 8,
              babCurve: 'full',
              fortCurve: 'good',
              refCurve: 'good',
              willCurve: 'good',
              skillPointsPerLevel: 2,
              trackCategory: 'racial_hd'
            }
          ]
        }
      });
      state = res.state;
      return res.id;
    };

    const enemy17 = makeHdEnemy(6, 5, 17);
    const enemy16 = makeHdEnemy(7, 5, 16);
    const enemy12 = makeHdEnemy(5, 6, 12);
    const enemy7 = makeHdEnemy(6, 6, 7);
    const ally7 = makeHdEnemy(4, 5, 7, 'NG');

    const hwRes = executeDnD35eSpellCast(state, casterSpawn.id, { x: 5, y: 5 }, {
      classId: 'cleric',
      spellId: 'holy_word',
      slotId: 's7'
    });
    expect(hwRes.success).toBe(true);
    state = hwRes.state;

    expect(getDnD35EntityData(state, enemy17).conditions).toContain('deafened');
    expect(getDnD35EntityData(state, enemy17).conditions).not.toContain('blinded');

    expect(getDnD35EntityData(state, enemy16).conditions).toContain('deafened');
    expect(getDnD35EntityData(state, enemy16).conditions).toContain('blinded');
    expect(getDnD35EntityData(state, enemy16).conditions).not.toContain('paralyzed');

    expect(getDnD35EntityData(state, enemy12).conditions).toContain('paralyzed');
    expect(getComponent(state, enemy7, ComponentType.Death)).toBeDefined();
    expect(getDnD35EntityData(state, ally7).conditions).toEqual([]);
    expect(getComponent(state, ally7, ComponentType.Death)).toBeUndefined();

    // Lesser Restoration heals 1d4 STR damage & steps exhausted -> fatigued, leaving permanent drain untouched
    const woundedAllyDnd = getDnD35EntityData(state, ally7);
    state = setDnD35EntityData(state, ally7, {
      ...woundedAllyDnd,
      conditions: ['exhausted'],
      abilityScores: {
        ...woundedAllyDnd.abilityScores,
        str: { base: 14, inherentBonus: 0, damage: 4, drain: 2, tempPenalty: 2 }
      }
    });
    const lrRes = executeDnD35eSpellCast(state, casterSpawn.id, { x: 4, y: 5 }, {
      classId: 'cleric',
      spellId: 'lesser_restoration',
      slotId: 's2'
    });
    expect(lrRes.success).toBe(true);
    const healedAllyDnd = getDnD35EntityData(lrRes.state, ally7);
    expect(healedAllyDnd.abilityScores.str.damage).toBeLessThan(4);
    expect(healedAllyDnd.abilityScores.str.drain).toBe(2);
    expect(healedAllyDnd.abilityScores.str.tempPenalty).toBe(0);
    expect(healedAllyDnd.conditions).toContain('fatigued');
    expect(healedAllyDnd.conditions).not.toContain('exhausted');
  });

  test('Exalted & Perfection Bonus Types: BoED Exalted AC competition vs armor, Touch exclusion, Incorporeal & Brilliant Energy preservation', () => {
    const exaltedMods: StatModifier[] = [
      { targetStat: 'ac', value: 8, bonusType: 'exalted', sourceId: 'vop_ac', sourcePath: 'feat:vop/ac' },
      {
        targetStat: 'ac',
        value: 5,
        bonusType: 'armor',
        sourceId: 'chainmail',
        sourcePath: 'item:chainmail',
        origin: 'mundane'
      },
      { targetStat: 'ac', value: 2, bonusType: 'deflection', sourceId: 'defl', sourcePath: 'feat:vop/deflection' }
    ];
    // Full AC: +8 exalted beats +5 armor +2 deflection = +10
    expect(resolveTypedModifiersWithBreakdown(exaltedMods).total).toBe(10);
    // Touch AC: exalted excluded -> only +2 deflection
    expect(resolveTypedModifiersWithBreakdown(exaltedMods, { ignoreArmorAndNatural: true }).total).toBe(2);
    // Incorporeal Touch AC: exalted preserved alongside deflection -> +10
    expect(
      resolveTypedModifiersWithBreakdown(exaltedMods, { ignoreArmorAndNatural: true, againstIncorporealTouch: true })
        .total
    ).toBe(10);
    // Brilliant Energy attack: ignores mundane armor (+5), keeps exalted (+8) + deflection (+2) = +10
    expect(resolveTypedModifiersWithBreakdown(exaltedMods, { effectTags: ['brilliant_energy'] }).total).toBe(10);

    // Stronger armor (+11) beats +8 exalted
    const heavyArmorMods: StatModifier[] = [
      { targetStat: 'ac', value: 8, bonusType: 'exalted', sourceId: 'vop_ac' },
      { targetStat: 'ac', value: 8, bonusType: 'armor', sourceId: 'armor', origin: 'mundane' },
      { targetStat: 'ac', value: 3, bonusType: 'armor_enhancement', sourceId: 'armor_enh' }
    ];
    expect(resolveTypedModifiersWithBreakdown(heavyArmorMods).total).toBe(11);

    // Non-AC exalted (saves) + perfection stacking
    const saveMods: StatModifier[] = [
      { targetStat: 'will', value: 2, bonusType: 'exalted', sourceId: 'exalted_will_1' },
      { targetStat: 'will', value: 1, bonusType: 'exalted', sourceId: 'exalted_will_2' },
      { targetStat: 'will', value: 2, bonusType: 'perfection', sourceId: 'perf_1' },
      { targetStat: 'will', value: 3, bonusType: 'perfection', sourceId: 'perf_2' }
    ];
    expect(resolveTypedModifiersWithBreakdown(saveMods).total).toBe(5);
  });

  test('Practiced Spellcaster caps +4 CL at totalHD BEFORE uncapped CL bonuses', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;
    const spell = sys.spells['blade_barrier'] ?? sys.spells['magic_weapon']!;

    const clericMods: StatModifier[] = [
      {
        targetStat: 'caster_level',
        value: 4,
        bonusType: 'untyped',
        sourceId: 'practiced_spellcaster:cleric',
        sourcePath: 'feat:practiced_spellcaster:cleric/cl',
        capByActorMetric: 'total_hd',
        condition: { effectTagsAll: ['casting_class:cleric'] }
      },
      {
        targetStat: 'caster_level',
        value: 2,
        bonusType: 'untyped',
        sourceId: 'war_caster',
        sourcePath: 'class:ordained_champion/feature:war_caster'
      }
    ];

    // Base CL 17 + Practiced Spellcaster (+4 -> capped at 20 HD) + War Caster (+2 uncapped) = 22
    expect(
      resolveSpellEffectiveCasterLevel(spell, 17, clericMods, {
        actorTotalHd: 20,
        castingClassId: 'cleric'
      })
    ).toBe(22);

    // Base CL 4, total HD 10 -> 4 + 4 = 8 (+ 2 uncapped = 10), does not match different castingClassId
    expect(
      resolveSpellEffectiveCasterLevel(spell, 4, clericMods, {
        actorTotalHd: 10,
        castingClassId: 'cleric'
      })
    ).toBe(10);
    expect(
      resolveSpellEffectiveCasterLevel(spell, 4, clericMods, {
        actorTotalHd: 10,
        castingClassId: 'wizard'
      })
    ).toBe(6);
  });

  test('Metamagic Engine: Persistent Spell (24h & eligibility), Divine Metamagic (TU fuel) & Metamagic Rods', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;
    let state = buildGameState(campaign);

    // 24-hour duration via getTurnsPerDay
    const persistentTurns = parseSpellDurationTurns('1 round/level', 17, { persistent: true });
    expect(persistentTurns.durationTurns).toBe(getTurnsPerDay());

    // Range & duration validation
    const divinePower = sys.spells['divine_power']!;
    const prayer = sys.spells['prayer']!;
    const bullStrength = sys.spells['bulls_strength']!; // Touch range -> ineligible
    const cureLight = sys.spells['cure_light_wounds']!; // Instantaneous -> ineligible
    expect(validateMetamagicForSpell(divinePower, ['persistent_spell'], sys).valid).toBe(true);
    expect(validateMetamagicForSpell(prayer, ['persistent_spell'], sys).valid).toBe(true);
    expect(validateMetamagicForSpell(bullStrength, ['persistent_spell'], sys).valid).toBe(false);
    expect(validateMetamagicForSpell(cureLight, ['persistent_spell'], sys).valid).toBe(false);

    // Rod item definition (Extend, Lesser: maxSpellLevel 3, 3/day)
    const lesserExtendRodId = 'rod_extend_lesser_test';
    state = {
      ...state,
      campaign: {
        ...state.campaign,
        items: {
          ...state.campaign.items,
          [lesserExtendRodId]: {
            id: lesserExtendRodId,
            name: 'Metamagic Rod (Extend, Lesser)',
            category: 'rod',
            weight: 5,
            value: 3000,
            description: 'Extends up to 3rd-level spells 3/day.',
            tags: ['rod'],
            metamagicRodDescriptor: {
              metamagicFeatId: 'extend_spell',
              maxSpellLevel: 3,
              usesPerDay: 3
            }
          } as never
        }
      }
    };

    const spawn = spawnTestActor(state, {
      x: 4,
      y: 4,
      alignment: 'NG',
      dndData: {
        tracks: [
          {
            trackId: 'cleric',
            levels: 10,
            hitDieSides: 8,
            babCurve: 'three_quarters',
            fortCurve: 'good',
            refCurve: 'poor',
            willCurve: 'good',
            skillPointsPerLevel: 2,
            trackCategory: 'pc'
          }
        ],
        feats: ['extend_spell', 'persistent_spell', 'divine_metamagic:persistent_spell'],
        activeClassFeatures: ['turn_or_rebuke_undead'],
        abilityScores: {
          str: { base: 14, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          dex: { base: 10, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          con: { base: 14, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          int: { base: 10, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          wis: { base: 20, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          cha: { base: 20, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 } // +5 mod -> 8 TU/day
        },
        spellbooksByClass: {
          cleric: {
            classId: 'cleric',
            castingMode: 'prepared',
            castingTradition: 'divine',
            spellAcquisitionMode: 'prayerbook_full_list',
            governingAbility: 'wis',
            effectiveCasterLevel: 10,
            maxCastableSpellLevel: 5,
            knownSpellIds: ['divine_power', 'magic_vestment'],
            preparedSpellIds: ['divine_power', 'magic_vestment'],
            spellsPerDay: { '0': 6, '1': 5, '2': 5, '3': 4, '4': 3, '5': 2 },
            preparedSlots: [
              { slotId: 'slot_dp', spellLevel: 4, slotKind: 'general', preparedSpellId: 'divine_power', expended: false },
              {
                slotId: 'slot_mv',
                spellLevel: 3,
                slotKind: 'general',
                preparedSpellId: 'magic_vestment',
                expended: false
              }
            ]
          }
        }
      }
    });
    state = spawn.state;
    state = syncActorResourcePoolsComponent(state, spawn.id, getDnD35EntityData(state, spawn.id), sys);

    let rodEntityId: EntityId;
    [state, rodEntityId] = createEntity(state);
    state = addComponent(state, rodEntityId, {
      type: ComponentType.Item,
      itemId: lesserExtendRodId,
      instanceId: 'rod_inst_1' as never,
      charges: 3
    });
    const inv = getComponent(state, spawn.id, ComponentType.Inventory)!;
    state = addComponent(state, spawn.id, { ...inv, items: [rodEntityId] });

    // 1. DMM Persist on Divine Power consumes 1 + 6 = 7 Turn Undead attempts and +0 slot bump
    const castDmm = executeDnD35eSpellCast(state, spawn.id, { x: 4, y: 4 }, {
      classId: 'cleric',
      spellId: 'divine_power',
      slotId: 'slot_dp',
      divineMetamagicSubstitutions: [
        { featId: 'divine_metamagic', targetMetamagicFeatId: 'persistent_spell' }
      ]
    });
    expect(castDmm.success).toBe(true);
    state = castDmm.state;
    const poolAfterDmm = getComponent(state, spawn.id, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(poolAfterDmm.pools['turn_undead']?.current).toBe(1); // 8 - 7 = 1
    const statusAfterDmm = getComponent(state, spawn.id, ComponentType.StatusEffects) as StatusEffectsComponent;
    const dpEff = statusAfterDmm.activeEffects.find((e) => e.effectId === 'spell:divine_power');
    expect(dpEff?.duration).toBe(getTurnsPerDay());

    // 2. Lesser Extend Rod fails on 4th-level spell & succeeds on 3rd-level Magic Vestment
    const book = getDnD35EntityData(state, spawn.id).spellbooksByClass!['cleric']!;
    const rejectedRod = planMetamagicSubstitutions(
      state,
      spawn.id,
      { classId: 'cleric', spellId: 'divine_power', metamagicRodEntityId: rodEntityId },
      4,
      book,
      sys
    );
    expect(rejectedRod.ok).toBe(false);

    const castRod = executeDnD35eSpellCast(state, spawn.id, { x: 4, y: 4 }, {
      classId: 'cleric',
      spellId: 'magic_vestment',
      slotId: 'slot_mv',
      metamagicRodEntityId: rodEntityId
    });
    expect(castRod.success).toBe(true);
    state = castRod.state;
    expect(getComponent(state, rodEntityId, ComponentType.Item)?.charges).toBe(2);
    expect(summarizeMetamagic(['extend_spell'], sys, new Set(['extend_spell'])).slotBump).toBe(0);

    // 8-hour rest restores Lesser Extend Rod to 3/3 charges
    state = applyEightHourRestToActor(state, spawn.id).state;
    expect(getComponent(state, rodEntityId, ComponentType.Item)?.charges).toBe(3);
  });

  test('Dynamic valueFormula (Holy Warrior Reserve Feat) & Semantic Deity Tags', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;
    let state = buildGameState(campaign);

    const spawn = spawnTestActor(state, {
      x: 3,
      y: 3,
      alignment: 'NG',
      dndData: {
        deityId: 'enthariel',
        deityOfferedDomains: ['war', 'sun', 'law', 'healing'],
        domains: ['war', 'sun'],
        spontaneousDomainId: 'war',
        feats: ['holy_warrior'],
        spellbooksByClass: {
          cleric: {
            classId: 'cleric',
            castingMode: 'prepared',
            castingTradition: 'divine',
            spellAcquisitionMode: 'prayerbook_full_list',
            governingAbility: 'wis',
            effectiveCasterLevel: 17,
            maxCastableSpellLevel: 9,
            knownSpellIds: ['power_word_kill', 'divine_power'],
            preparedSpellIds: ['power_word_kill', 'divine_power'],
            spellsPerDay: { '4': 2, '7': 1, '9': 1 },
            preparedSlots: [
              { slotId: 'g9', spellLevel: 9, slotKind: 'general', preparedSpellId: 'blade_barrier', expended: false },
              { slotId: 'g7', spellLevel: 7, slotKind: 'general', preparedSpellId: 'holy_word', expended: false },
              { slotId: 'g3', spellLevel: 3, slotKind: 'general', preparedSpellId: 'magic_vestment', expended: false }
            ]
          }
        }
      }
    });
    state = spawn.state;

    // 9th-level slot convertible via spontaneous War domain -> +9 weapon damage
    const dag9 = evaluateDnD35eEntityDAG(state, spawn.id, { effectTags: ['weapon:melee'] })!;
    expect(dag9.selfTags).toContain('deity:enthariel');
    expect(dag9.selfTags).toContain('deity_offers_domain:war');
    const hwMod9 = dag9.statModifiers?.find((m) => m.sourceId.includes('holy_warrior_weapon_damage'));
    expect(hwMod9?.value).toBe(9);

    // Expend 9th-level slot -> drops dynamically to 7th -> +7 weapon damage
    const dnd = getDnD35EntityData(state, spawn.id);
    const clericBook = dnd.spellbooksByClass!['cleric']!;
    state = setDnD35EntityData(state, spawn.id, {
      ...dnd,
      spellbooksByClass: {
        cleric: {
          ...clericBook,
          preparedSlots: clericBook.preparedSlots!.map((s) => (s.slotId === 'g9' ? { ...s, expended: true } : s))
        }
      }
    });
    const dag7 = evaluateDnD35eEntityDAG(state, spawn.id, { effectTags: ['weapon:melee'] })!;
    expect(dag7.statModifiers?.find((m) => m.sourceId.includes('holy_warrior_weapon_damage'))?.value).toBe(7);

    // Expend remaining >= 4th slots -> drops to +0
    state = setDnD35EntityData(state, spawn.id, {
      ...getDnD35EntityData(state, spawn.id),
      spellbooksByClass: {
        cleric: {
          ...clericBook,
          preparedSlots: clericBook.preparedSlots!.map((s) => (s.spellLevel >= 4 ? { ...s, expended: true } : s))
        }
      }
    });
    const dag0 = evaluateDnD35eEntityDAG(state, spawn.id, { effectTags: ['weapon:melee'] })!;
    expect(dag0.statModifiers?.find((m) => m.sourceId.includes('holy_warrior_weapon_damage'))?.value).toBe(0);
    expect(sys.feats['holy_warrior']).toBeDefined();
  });

  test('Action Points (rules.rulesetOptions + on_level_up non-reset on rest) & Skill Tricks (Collector of Stories)', () => {
    const baseCampaign = loadCampaignFromDisk('dnd35e-crypt');
    expect(resolveDnD35eRulesetOptions(baseCampaign).actionPointsMode).toBe('none');
    expect(computeActionPointPoolMax(20, 'none')).toBe(0);
    expect(computeActionPointPoolMax(20, 'eberron')).toBe(15);
    expect(computeActionPointDieCount(20, 'eberron')).toBe(3);
    expect(computeActionPointDieCount(20, 'unearthed_arcana')).toBe(4);
    expect(rollActionPointBonus(20, 'unearthed_arcana', [2, 5, 3, 4]).bonus).toBe(5);

    const apCampaign = {
      ...baseCampaign,
      rules: {
        ...baseCampaign.rules,
        rulesetOptions: {
          ...(baseCampaign.rules.rulesetOptions ?? {}),
          actionPointsMode: 'eberron'
        }
      }
    };
    const sys = getDnD35SystemContent(apCampaign)!;
    let state = buildGameState(apCampaign);

    // Build an actor via Level-Up validating Action Points & Skill Tricks (2 SP cost, 1/lvl, floor(HD/2) cap)
    const heroSpawn = spawnTestActor(state, {
      x: 3,
      y: 3,
      alignment: 'NG',
      factionId: 'player',
      dndData: {
        tracks: [
          {
            trackId: 'cleric',
            levels: 1,
            hitDieSides: 8,
            babCurve: 'three_quarters',
            fortCurve: 'good',
            refCurve: 'poor',
            willCurve: 'good',
            skillPointsPerLevel: 2,
            trackCategory: 'pc'
          }
        ],
        abilityScores: {
          str: { base: 12, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          dex: { base: 10, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          con: { base: 12, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          int: { base: 14, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 }, // +2 INT -> 4 SP/lvl
          wis: { base: 16, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 },
          cha: { base: 12, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 }
        },
        skillRanks: { knowledge_religion: 5 },
        learnedSkillTricks: ['collector_of_stories'],
        statModifiers: [
          {
            targetStat: 'skills',
            value: 5,
            bonusType: 'competence',
            sourceId: 'skill_trick:collector_of_stories:collector_of_stories_lore_bonus',
            sourcePath: 'skill_trick:collector_of_stories/bundle:skill_trick:collector_of_stories/collector_of_stories_lore_bonus',
            condition: {
              selfTagsAll: ['pool_active:skill_trick:collector_of_stories'],
              effectTagsAny: ['skill_use:monster_lore']
            }
          }
        ]
      }
    });
    state = heroSpawn.state;
    state = syncActorResourcePoolsComponent(state, heroSpawn.id, getDnD35EntityData(state, heroSpawn.id), sys);

    // Action Points pool hydrated at lvl 1 (5 + floor(1/2) = 5), spent down to 3, NOT reset on 8h rest!
    const initPools = getComponent(state, heroSpawn.id, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(initPools.pools['action_points']?.max).toBe(5);
    expect(initPools.pools['action_points']?.current).toBe(5);
    state = addComponent(state, heroSpawn.id, {
      ...initPools,
      pools: {
        ...initPools.pools,
        action_points: { ...initPools.pools['action_points']!, current: 3 }
      }
    });
    state = refreshResourcePools(state, heroSpawn.id, 'rest_8h');
    const afterRestPools = getComponent(state, heroSpawn.id, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(afterRestPools.pools['action_points']?.current).toBe(3);

    // Collector of Stories grants +5 competence on trained K:Religion Monster Lore check & consumes 1/encounter pool
    const undeadTarget = spawnTestActor(state, {
      x: 4,
      y: 3,
      factionId: 'monsters',
      dndData: {
        creatureType: 'undead',
        cr: 12, // DC = 22. Base Take 10 + 5 ranks + 2 INT = 17 (fails), +5 Collector = 22 (succeeds!)
        damageReduction: { amount: 5, bypassTags: ['magic'] }
      }
    });
    state = undeadTarget.state;

    const loreFirst = evaluateAndRecordMonsterLore(state, heroSpawn.id, undeadTarget.id);
    expect(loreFirst.success).toBe(true);
    state = loreFirst.state;
    const afterTrickPool = getComponent(state, heroSpawn.id, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(afterTrickPool.pools['skill_trick:collector_of_stories']?.current).toBe(0);

    // Level-Up validation enforces 2-SP cost + floor(HD/2) trick limit + refreshes AP pool on level-up
    const actorBeforeLvlUp = getDnD35EntityData(state, heroSpawn.id);
    const badTrickChoice: LevelUpChoice = {
      classId: 'cleric',
      hpMethod: 'average',
      addedSkillRanks: { concentration: 3 }, // overspends 4 SP budget when paired with 2-SP trick!
      selectedSkillTricks: ['collector_of_stories'],
      selectedFeats: []
    };
    const badValidation = validateLevelUpStep(
      { ...actorBeforeLvlUp, learnedSkillTricks: [] },
      badTrickChoice,
      'skills',
      sys
    );
    expect(badValidation.valid).toBe(false);

    const validTrickChoice: LevelUpChoice = {
      classId: 'cleric',
      hpMethod: 'average',
      addedSkillRanks: { concentration: 2 },
      selectedSkillTricks: ['collector_of_stories'],
      selectedFeats: []
    };
    const goodValidation = validateLevelUpStep(
      { ...actorBeforeLvlUp, learnedSkillTricks: [] },
      validTrickChoice,
      'skills',
      sys
    );
    expect(goodValidation.valid).toBe(true);

    // Level up actor to Cleric 2 -> AP pool max grows 5 -> 6 and refills to full (6)!
    const lvlRes = applyLevelUpToActor(state, heroSpawn.id, {
      classId: 'cleric',
      hpMethod: 'average',
      addedSkillRanks: { concentration: 4 },
      selectedFeats: []
    });
    expect(lvlRes.success).toBe(true);
    const postLvlPools = getComponent(lvlRes.state, heroSpawn.id, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(postLvlPools.pools['action_points']?.max).toBe(6);
    expect(postLvlPools.pools['action_points']?.current).toBe(6);
  });
});
