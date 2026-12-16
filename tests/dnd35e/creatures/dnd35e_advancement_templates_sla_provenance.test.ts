import { describe, expect, test } from 'bun:test';
import { addComponent, getComponent } from '../../../src/core/ecs/ecs_core.ts';
import { getTurnsPerDay } from '../../../src/systems/world_clock.system.ts';
import { initRNG } from '../../../src/core/rng.ts';
import { hydrateArchetypeData } from '../../../src/rulesets/dnd35e/archetype_resolver.ts';
import { advanceMonsterByHitDice } from '../../../src/rulesets/dnd35e/creature_advancement.ts';
import { validateDnD35eSystemContentIntegrity } from '../../../src/rulesets/dnd35e/dnd35e_validator.ts';
import { rebuildActorStateFromLevelHistory } from '../../../src/rulesets/dnd35e/level_ledger.ts';
import { executeSpellLikeAbility, initiateSpellLikeAbilityUse } from '../../../src/rulesets/dnd35e/magic/sla_resolver.ts';
import {
  collectActorSpellLikeAbilities,
  getSlaCalendarDay,
  resolveSlaCasterLevel,
  validateMetaSlaApplication
} from '../../../src/rulesets/dnd35e/magic/sla_scaling.ts';
import { syncActorResourcePoolsComponent } from '../../../src/rulesets/dnd35e/progression/ledger_resource_pools.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { applyCreatureTemplate } from '../../../src/rulesets/dnd35e/templates.ts';
import {
  getDnD35SystemContent,
  type DnD35Archetype,
  type DnD35SystemContent
} from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { buildDnD35eQuickcastModel } from '../../../src/rulesets/dnd35e/ui/dnd35e_quickcast_model.ts';
import {
  ComponentType,
  type FighterComponent,
  type ResourcePoolComponent
} from '../../../src/types/components.types.ts';
import { buildClericDraft, createLiveDnD35eActor, levelUpActorTo } from '../../_helpers/dnd35e_live.ts';
import { buildGameState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';

describe('Wave 221B — Batch 4 (Gaps 1–6): Creature Advancement, Non-Destructive Templates, SLA/Meta-SLA & Lifecycle Provenance', () => {
  test('Gap 1: declarative advancementCrDivisor from creature_types/*.json & explicit advancementByHd matrix scaling', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;

    // Declarative advancementCrDivisor on creature_types/*.json (Dragon/Outsider = 2, Animal/etc. = 3)
    expect(sys.creatureTypes['dragon']?.advancementCrDivisor).toBe(2);
    expect(sys.creatureTypes['outsider']?.advancementCrDivisor).toBe(2);
    expect(sys.creatureTypes['animal']?.advancementCrDivisor).toBe(3);

    const makeBaseArch = (creatureType: string): DnD35Archetype => ({
      archetypeId: `test_${creatureType}`,
      name: `Test ${creatureType}`,
      creatureType,
      sizeCategory: 'medium',
      cr: 2,
      weaponDice: '1d6',
      naturalArmorBonus: 2,
      abilityScores: { str: 14, dex: 14, con: 14, int: 4, wis: 12, cha: 8 },
      tracks: [
        {
          trackId: `racial_${creatureType}`,
          levels: 3,
          hitDieSides: 10,
          babCurve: 'full',
          fortCurve: 'good',
          refCurve: 'good',
          willCurve: 'poor',
          skillPointsPerLevel: 2
        }
      ],
      feats: [],
      subtypes: [],
      naturalWeapons: []
    });

    // +6 HD: Dragon (divisor 2 -> +3 CR), Outsider (divisor 2 -> +3 CR), Animal (divisor 3 -> +2 CR)
    expect(advanceMonsterByHitDice(makeBaseArch('dragon'), 9, sys).cr).toBe(5);
    expect(advanceMonsterByHitDice(makeBaseArch('outsider'), 9, sys).cr).toBe(5);
    expect(advanceMonsterByHitDice(makeBaseArch('animal'), 9, sys).cr).toBe(4);

    const baseArchetype: DnD35Archetype = {
      ...makeBaseArch('magical_beast'),
      advancementByHd: {
        '6': {
          sizeCategory: 'large',
          abilityDeltas: { str: 8, dex: -2, con: 4 },
          naturalArmorDelta: 3,
          saveBonuses: { fort: 1, will: 2 },
          attackBonusDelta: 1
        }
      }
    };

    const advanced = advanceMonsterByHitDice(baseArchetype, 6, sys);
    expect(advanced.sizeCategory).toBe('large');
    // 14 + 8 (size/matrix delta) + 1 (4th-HD ability bump on highest stat STR) = 23
    expect(advanced.abilityScores.str).toBe(23);
    expect(advanced.abilityScores.dex).toBe(12);
    expect(advanced.abilityScores.con).toBe(18);
    expect(advanced.naturalArmorBonus).toBe(5);
    expect(advanced.tracks[0]?.levels).toBe(6);

    // Live runtime hydration delegates racial-HD levelOverride to advanceMonsterByHitDice
    const hydratedAdv = hydrateArchetypeData(baseArchetype, 6, sys as unknown as Record<string, unknown>);
    expect(hydratedAdv.sizeCategory).toBe('large');
    expect(hydratedAdv.abilityScores.str.base).toBe(23);
    expect(hydratedAdv.naturalArmorBonus).toBe(5);
    expect(hydratedAdv.tracks[0]?.levels).toBe(6);
  });

  test('Gap 2: non-destructive template application preserves racial identity and survives level-history recalculation', () => {
    initRNG(22142);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;
    const baseState = buildGameState(campaign);

    const created = createLiveDnD35eActor(baseState, buildClericDraft('Seraphiel', 'pelor', 'LG'), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    let state = levelUpActorTo(created.state, created.entityId, 'cleric', 4);
    const actorId = created.entityId;

    const beforeDnd = getDnD35EntityData(state, actorId);
    const celestialTpl = sys.templates['celestial']!;
    expect(celestialTpl).toBeDefined();

    const templated = applyCreatureTemplate(beforeDnd, celestialTpl, { sysContent: sys });
    expect(templated.appliedTemplateIds).toContain('celestial');
    expect(templated.raceId).toBe(beforeDnd.raceId);
    expect(templated.tracks).toEqual(beforeDnd.tracks);

    // Recalculate from levelHistory and verify appliedTemplateIds remain intact
    state = setDnD35EntityData(state, actorId, templated);
    const savedDnd = getDnD35EntityData(state, actorId);
    const rebuilt = rebuildActorStateFromLevelHistory(savedDnd, savedDnd.levelHistory ?? [], sys);
    expect(rebuilt.appliedTemplateIds).toContain('celestial');
    expect(rebuilt.raceId).toBe('human');
  });

  test('Gaps 3 & 4: live SLA execution, daily pool deduction, Quickcast SLA projection & Meta-SLA (Quicken, Empower, Purify)', () => {
    initRNG(22143);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;
    const baseState = buildGameState(campaign);

    // Build a Level 12 Cleric actor through real live creation + level-up
    const created = createLiveDnD35eActor(baseState, buildClericDraft('Celestia', 'pelor', 'LG'), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    let state = levelUpActorTo(created.state, created.entityId, 'cleric', 12, {
      featOverridesByHd: {
        6: 'empower_spell_like_ability',
        9: 'quicken_spell_like_ability',
        12: 'purify_spell_like_ability'
      }
    });
    const casterId = created.entityId;

    // Spawn an evil enemy target at (7, 5)
    const foeCreated = createLiveDnD35eActor(state, buildClericDraft('Vex', 'gruumsh', 'CE'), {
      isPlayer: false,
      factionId: 'monster',
      x: 7,
      y: 5
    });
    state = foeCreated.state;
    const foeId = foeCreated.entityId;
    const foeFighterBefore = getComponent(state, foeId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, foeId, { ...foeFighterBefore, hp: 120, maxHp: 120 });

    // Grant a canonical SLA entry (magic_missile, 3/day, CL = total_hd = 12) and sync resource pools
    const curDnd = getDnD35EntityData(state, casterId);
    const updatedDnd = {
      ...curDnd,
      spellLikeAbilities: [
        ...(curDnd.spellLikeAbilities ?? []),
        {
          spellId: 'magic_missile',
          usesPerDay: 3,
          casterLevelFormula: 'total_hd' as const,
          scalingAbility: 'cha' as const,
          sourceId: 'test_innate_sla'
        }
      ]
    };
    state = setDnD35EntityData(state, casterId, updatedDnd);
    state = syncActorResourcePoolsComponent(state, casterId, updatedDnd, sys);

    // Verify SLA collection, CL scaling, and Quickcast model projection
    const collected = collectActorSpellLikeAbilities(getDnD35EntityData(state, casterId), sys);
    const mmEntry = collected.find((e) => e.spellId === 'magic_missile')!;
    expect(mmEntry).toBeDefined();
    expect(resolveSlaCasterLevel(mmEntry, getDnD35EntityData(state, casterId))).toBe(12);

    const poolComp = getComponent(state, casterId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(poolComp.pools['sla:magic_missile']?.max).toBe(3);

    const qcModel = buildDnD35eQuickcastModel(state, casterId, {
      activeModifierIds: [],
      collapsedClassIds: []
    });
    expect(qcModel.sla).toBeDefined();
    expect(qcModel.sla?.tiles.some((t) => t.spellId === 'magic_missile')).toBe(true);

    // Validate Meta-SLA CL rules (Magic Missile is level 1: Quicken requires CL >= 2*1 + 8 = 10 -> OK at CL 12; Empower requires CL >= 4 -> OK)
    const mmSpell = sys.spells['magic_missile']!;
    const currentDay = getSlaCalendarDay(state);
    const quickenCheck = validateMetaSlaApplication(
      getDnD35EntityData(state, casterId),
      mmSpell,
      12,
      ['quicken_spell_like_ability'],
      sys,
      currentDay
    );
    expect(quickenCheck.valid).toBe(true);
    expect(quickenCheck.actionOverride).toBe('swift');

    const tooLowClQuicken = validateMetaSlaApplication(
      getDnD35EntityData(state, casterId),
      mmSpell,
      6,
      ['quicken_spell_like_ability'],
      sys,
      currentDay
    );
    expect(tooLowClQuicken.valid).toBe(false);

    const empowerCheck = validateMetaSlaApplication(
      getDnD35EntityData(state, casterId),
      mmSpell,
      12,
      ['empower_spell_like_ability'],
      sys,
      currentDay
    );
    expect(empowerCheck.valid).toBe(true);
    expect(empowerCheck.damageMultiplier).toBe(1.5);

    const purifyCheck = validateMetaSlaApplication(
      getDnD35EntityData(state, casterId),
      mmSpell,
      12,
      ['purify_spell_like_ability'],
      sys,
      currentDay
    );
    expect(purifyCheck.valid).toBe(true);
    expect(purifyCheck.alignmentDamageProfile?.good?.multiplier).toBe(0);
    expect(purifyCheck.alignmentDamageProfile?.neutral?.multiplier).toBe(0.5);
    expect(purifyCheck.alignmentDamageProfile?.evil?.multiplier).toBe(1);

    // Verify initiateSpellLikeAbilityUse passes spell.level (1), NOT slaCl (12), in targeting context
    const initSla = initiateSpellLikeAbilityUse(state, casterId, 'sla:magic_missile');
    expect(initSla.success).toBe(true);
    expect(initSla.state.targetingMode?.active).toBe(true);
    expect(initSla.state.targetingMode?.context?.spellLevel).toBe(mmSpell.level);

    // Execute Quickened SLA against evil foe
    const execRes = executeSpellLikeAbility(state, casterId, { x: 7, y: 5, z: 0 }, {
      spellId: 'magic_missile',
      metaFeatIds: ['quicken_spell_like_ability']
    });
    expect(execRes.success).toBe(true);
    state = execRes.state;

    // Pool charge decremented from 3 -> 2 and enemy took damage
    const afterPool = getComponent(state, casterId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(afterPool.pools['sla:magic_missile']?.current).toBe(2);
    const foeAfter = getComponent(state, foeId, ComponentType.Fighter) as FighterComponent;
    expect(foeAfter.hp).toBeLessThan(120);

    // Meta-SLA daily remaining budget decremented from 3 -> 2
    const metaKey = 'quicken_spell_like_ability:magic_missile';
    expect(getDnD35EntityData(state, casterId).metaSlaUsesRemainingByKey?.[metaKey]).toBe(2);

    // Execute Empower Spell-Like Ability LIVE and verify boosted damage & Empower budget deduction
    initRNG(22149);
    const baselineHpBefore = 120;
    const baselineState = addComponent(state, foeId, { ...foeAfter, hp: baselineHpBefore, maxHp: baselineHpBefore });
    const baseCast = executeSpellLikeAbility(baselineState, casterId, { x: 7, y: 5, z: 0 }, {
      spellId: 'magic_missile'
    });
    const baseDmg =
      baselineHpBefore - (getComponent(baseCast.state, foeId, ComponentType.Fighter) as FighterComponent).hp;

    initRNG(22149);
    const empCast = executeSpellLikeAbility(baselineState, casterId, { x: 7, y: 5, z: 0 }, {
      spellId: 'magic_missile',
      metaFeatIds: ['empower_spell_like_ability']
    });
    expect(empCast.success).toBe(true);
    const empDmg =
      baselineHpBefore - (getComponent(empCast.state, foeId, ComponentType.Fighter) as FighterComponent).hp;
    expect(empDmg).toBeGreaterThan(baseDmg);
    expect(
      getDnD35EntityData(empCast.state, casterId).metaSlaUsesRemainingByKey?.['empower_spell_like_ability:magic_missile']
    ).toBe(2);

    // Execute Purify Spell-Like Ability LIVE against Good (0 dmg), Neutral (half dmg), and Evil (full dmg) targets
    const goodFoe = createLiveDnD35eActor(baselineState, buildClericDraft('GoodFoe', 'pelor', 'LG'), {
      isPlayer: false,
      factionId: 'monster',
      x: 7,
      y: 6
    });
    const neutralFoe = createLiveDnD35eActor(goodFoe.state, buildClericDraft('NeutFoe', 'obad_hai', 'N'), {
      isPlayer: false,
      factionId: 'monster',
      x: 7,
      y: 7
    });
    let purifyState = neutralFoe.state;
    const goodFoeId = goodFoe.entityId;
    const neutralFoeId = neutralFoe.entityId;
    purifyState = addComponent(purifyState, goodFoeId, {
      ...(getComponent(purifyState, goodFoeId, ComponentType.Fighter) as FighterComponent),
      hp: 100,
      maxHp: 100
    });
    purifyState = addComponent(purifyState, neutralFoeId, {
      ...(getComponent(purifyState, neutralFoeId, ComponentType.Fighter) as FighterComponent),
      hp: 100,
      maxHp: 100
    });

    // Give caster unlimited/at-will magic_missile pool to also verify unlimited SLA bypasses 0-charge block
    const pPoolComp = getComponent(purifyState, casterId, ComponentType.ResourcePool) as ResourcePoolComponent;
    purifyState = addComponent(purifyState, casterId, {
      ...pPoolComp,
      pools: {
        ...pPoolComp.pools,
        'sla:magic_missile': {
          ...pPoolComp.pools['sla:magic_missile']!,
          current: 0,
          unlimitedUses: true
        }
      }
    });
    const unlimitedQc = buildDnD35eQuickcastModel(purifyState, casterId, {
      activeModifierIds: [],
      collapsedClassIds: []
    });
    const unlimitedTile = unlimitedQc.sla?.tiles.find((t) => t.spellId === 'magic_missile');
    expect(unlimitedTile?.isUnlimited).toBe(true);
    expect(unlimitedTile?.isDisabled).toBe(false);

    initRNG(22150);
    const purifyGood = executeSpellLikeAbility(purifyState, casterId, { x: 7, y: 6, z: 0 }, {
      spellId: 'magic_missile',
      metaFeatIds: ['purify_spell_like_ability']
    });
    expect(purifyGood.success).toBe(true);
    expect((getComponent(purifyGood.state, goodFoeId, ComponentType.Fighter) as FighterComponent).hp).toBe(100);

    initRNG(22150);
    const purifyNeutral = executeSpellLikeAbility(purifyState, casterId, { x: 7, y: 7, z: 0 }, {
      spellId: 'magic_missile',
      metaFeatIds: ['purify_spell_like_ability']
    });
    expect(purifyNeutral.success).toBe(true);
    const neutralDmg =
      100 - (getComponent(purifyNeutral.state, neutralFoeId, ComponentType.Fighter) as FighterComponent).hp;

    initRNG(22150);
    const purifyEvil = executeSpellLikeAbility(purifyState, casterId, { x: 7, y: 5, z: 0 }, {
      spellId: 'magic_missile',
      metaFeatIds: ['purify_spell_like_ability']
    });
    expect(purifyEvil.success).toBe(true);
    const evilDmg =
      120 - (getComponent(purifyEvil.state, foeId, ComponentType.Fighter) as FighterComponent).hp;
    expect(evilDmg).toBeGreaterThan(neutralDmg);
    expect(neutralDmg).toBeGreaterThan(0);

    // Advance calendar by 1 full day -> Meta-SLA budget resets cleanly on next day
    const nextDayState = { ...state, globalTurn: state.globalTurn + getTurnsPerDay(state.campaign) };
    const nextDay = getSlaCalendarDay(nextDayState);
    expect(nextDay).toBeGreaterThan(currentDay);
    const nextDayCheck = validateMetaSlaApplication(
      getDnD35EntityData(state, casterId),
      mmSpell,
      12,
      ['quicken_spell_like_ability'],
      sys,
      nextDay
    );
    expect(nextDayCheck.valid).toBe(true);
  });

  test('Gaps 5 & 6: Lifecycle provenance tagging (canonical vs simulation_assumption) and validator sourceReference gate', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;

    // Verify canonical PHB Table 6-5 races carry provenance='canonical' + non-empty sourceReference
    const humanTable = sys.stageTables?.['human'];
    expect(humanTable?.provenance).toBe('canonical');
    expect(humanTable?.sourceReference).toContain('PHB Table 6-5');

    // Non-PHB species carry explicit simulation_assumption provenance
    const wolfTable = sys.stageTables?.['wolf'];
    expect(wolfTable?.provenance).toBe('simulation_assumption');

    // Species compatibility rules are explicitly tagged simulation_assumption
    const compatRules = Object.values(sys.speciesCompatibility ?? {});
    expect(compatRules.length).toBeGreaterThan(0);
    for (const rule of compatRules) {
      expect(rule.provenance).toBe('simulation_assumption');
    }

    // Validator rejects a canonical stage table missing sourceReference
    const badSys: DnD35SystemContent = {
      ...sys,
      stageTables: {
        ...(sys.stageTables ?? {}),
        bad_canonical_race: {
          ...humanTable!,
          raceId: 'bad_canonical_race',
          provenance: 'canonical',
          sourceReference: ''
        }
      }
    };
    const errs = validateDnD35eSystemContentIntegrity(badSys);
    expect(
      errs.some((e) => e.path.includes('bad_canonical_race') && e.message.includes('sourceReference'))
    ).toBe(true);
  });
});
