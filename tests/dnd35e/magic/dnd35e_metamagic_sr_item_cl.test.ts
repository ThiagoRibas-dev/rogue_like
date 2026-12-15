import { describe, expect, test } from 'bun:test';
import { addComponent, getComponent } from '../../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../../src/core/ecs/ecs_item_promoter.ts';
import { initRNG } from '../../../src/core/rng.ts';
import { evaluateDnD35eEntityDAG } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { resolveEffectivePoolActionRangeFt } from '../../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import { dnd35eRulesetContract } from '../../../src/rulesets/dnd35e/dnd35e_ruleset.ts';
import {
  resolveEffectiveResistanceAgainstEffect,
  toggleVoluntarySpellResistance
} from '../../../src/rulesets/dnd35e/magic/resistance_resolver.ts';
import {
  resolveMetamagicEffectiveCastingTime,
  setActorSanctumArea,
  summarizeMetamagic
} from '../../../src/rulesets/dnd35e/magic/spell_cast_helpers.ts';
import {
  executeDnD35eSpellCast,
  processPendingSpellEchoesOnTurnStart,
  resolveDnD35eSpellItemEffect
} from '../../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { hydratePreparedSpellSlot } from '../../../src/rulesets/dnd35e/magic/spellbook_actions.ts';
import { evaluatePrerequisiteAST } from '../../../src/rulesets/dnd35e/prerequisites.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { matchesEntityTagCondition } from '../../../src/systems/reaction.system.ts';
import { ComponentType, type FighterComponent, type InventoryComponent } from '../../../src/types/components.types.ts';
import { IntentType } from '../../../src/types/intents/intent.enum.ts';
import { buildClericDraft, createLiveDnD35eActor, levelUpActorTo } from '../../_helpers/dnd35e_live.ts';
import { buildGameState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';

describe('Wave 221A (B3.4–B3.11): Metamagic Extensions, Delivery/Temporal Tags, SR, Item CL & Pool Range', () => {
  test('B3.4–B3.6: Rapid Spell, Repeat Spell, Sacred/Purify/Searing/Sanctum/Sculpt/Smiting metamagic descriptors', () => {
    initRNG(22104);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const baseState = buildGameState(campaign);
    const sys = getDnD35SystemContent(campaign)!;

    // Rapid Spell steps full_round / 1_round -> standard, 10_minutes -> 1_minute
    const rapidSummary = summarizeMetamagic(['rapid_spell'], sys);
    expect(resolveMetamagicEffectiveCastingTime('full_round', rapidSummary)).toBe('standard');
    expect(resolveMetamagicEffectiveCastingTime('10_minutes', rapidSummary)).toBe('1_minute');

    // Metamagic summary aggregation across Repeat, Sacred, Sanctum, Sculpt, Searing, Smiting, Purify
    const summary = summarizeMetamagic(
      [
        'repeat_spell',
        'sacred_spell',
        'sanctum_spell',
        'sculpt_spell',
        'searing_spell',
        'smiting_spell',
        'purify_spell'
      ],
      sys
    );
    expect(summary.delayedEcho?.delayRounds).toBe(1);
    expect(summary.damageConversion?.splitUntypedRatio).toBe(0.5);
    expect(summary.damageConversion?.bypassEnergyResistance).toBe(true);
    expect(summary.damageConversion?.halfDamageAgainstImmunity).toBe(true);
    expect(summary.locationCondition?.inSanctumEffectiveLevelDelta).toBe(1);
    expect(summary.aoeShapeRemapOptions?.length).toBeGreaterThan(0);
    expect(summary.imbueTouchIntoWeapon?.maxHoldRounds).toBe(10);
    expect(summary.alignmentDamageProfile?.good?.multiplier).toBe(0);
    expect(summary.alignmentDamageProfile?.neutral?.multiplier).toBe(0.5);
    expect(summary.alignmentDamageProfile?.evil?.dieStepDelta).toBe(1);

    // Repeat Spell live echo processing on caster turn start
    const casterRes = createLiveDnD35eActor(baseState, buildClericDraft('Vaelen', 'pelor', 'LG'), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    const enemyRes = createLiveDnD35eActor(casterRes.state, buildClericDraft('Cultist', 'pelor', 'CE'), {
      isPlayer: false,
      factionId: 'monsters',
      x: 7,
      y: 5
    });
    let state = levelUpActorTo(enemyRes.state, casterRes.entityId, 'cleric', 7);
    const casterId = casterRes.entityId;
    const enemyId = enemyRes.entityId;
    const designateRes = dnd35eRulesetContract.resolveUseAbility!(state, {
      type: IntentType.UseAbility,
      entityId: casterId,
      effectId: 'dnd35e:designate_sanctum'
    });
    expect(designateRes.success).toBe(true);
    state = designateRes.state;
    expect(getDnD35EntityData(state, casterId).sanctumAreaId).toBe(state.currentAreaId);
    const clearRes = dnd35eRulesetContract.resolveUseAbility!(state, {
      type: IntentType.UseAbility,
      entityId: casterId,
      effectId: 'dnd35e:clear_sanctum'
    });
    expect(clearRes.success).toBe(true);
    expect(getDnD35EntityData(clearRes.state, casterId).sanctumAreaId).toBeUndefined();
    state = setActorSanctumArea(clearRes.state, casterId, state.currentAreaId);
    expect(getDnD35EntityData(state, casterId).sanctumAreaId).toBe(state.currentAreaId);

    // Queue a pending Repeat Spell echo of inflict_light_wounds / magic_missile due on current turn
    const dnd = getDnD35EntityData(state, casterId);
    state = setDnD35EntityData(state, casterId, {
      ...dnd,
      pendingSpellEchoes: [
        {
          castId: 'echo_1',
          spellId: 'magic_missile',
          classId: 'cleric',
          casterLevel: 7,
          targetPos: { x: 7, y: 5, z: 0 },
          targetEntityId: enemyId,
          triggerTurn: state.globalTurn,
          remainingTriggers: 1
        }
      ]
    });
    const enemyHpBefore = (getComponent(state, enemyId, ComponentType.Fighter) as FighterComponent).hp;
    state = processPendingSpellEchoesOnTurnStart(state, casterId);
    const enemyHpAfter = (getComponent(state, enemyId, ComponentType.Fighter) as FighterComponent).hp;
    expect(enemyHpAfter).toBeLessThan(enemyHpBefore);
    expect(getDnD35EntityData(state, casterId).pendingSpellEchoes ?? []).toHaveLength(0);
  });

  test('B3.7: delivery & temporal condition tags match cleanly in matchesEntityTagCondition', () => {
    const cond = {
      deliveryMode: 'ray' as const,
      firstDeliveryOnly: true,
      combatRoundMax: 1
    };
    expect(
      matchesEntityTagCondition(
        cond,
        undefined,
        ['delivery:ray', 'delivery:first_ray', 'temporal:first_round_of_combat'],
        []
      )
    ).toBe(true);
    expect(
      matchesEntityTagCondition(
        cond,
        undefined,
        ['delivery:ray', 'delivery:subsequent_ray', 'temporal:first_round_of_combat'],
        []
      )
    ).toBe(false);
    expect(
      matchesEntityTagCondition(
        cond,
        undefined,
        ['delivery:ray', 'delivery:first_ray', 'temporal:combat_round:2'],
        []
      )
    ).toBe(false);
  });

  test('B3.8 & B3.9: additive spell_resistance_bonus, min_spell_resistance prerequisite & voluntary SR lowering', () => {
    initRNG(22108);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const baseState = buildGameState(campaign);
    const sys = getDnD35SystemContent(campaign)!;

    // Prerequisite check for min_spell_resistance
    const reactiveFeat = sys.feats['reactive_resistance']!;
    expect(
      evaluatePrerequisiteAST(reactiveFeat.prerequisites!, {
        totalBab: 0,
        casterLevel: 5,
        sizeCategory: 'medium',
        abilityScores: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
        feats: [],
        skillRanks: {},
        classLevels: { cleric: 5 },
        tags: [],
        effectiveSpellResistance: 0
      })
    ).toBe(false);
    expect(
      evaluatePrerequisiteAST(reactiveFeat.prerequisites!, {
        totalBab: 0,
        casterLevel: 5,
        sizeCategory: 'medium',
        abilityScores: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
        feats: [],
        skillRanks: {},
        classLevels: { cleric: 5 },
        tags: [],
        effectiveSpellResistance: 16
      })
    ).toBe(true);

    // Live Drow actor with innate SR + Reactive Resistance (+2 additive SR + immediate voluntary toggle)
    const drowDraft = {
      ...buildClericDraft('Viconia', 'pelor', 'LN'),
      raceId: 'drow',
      selectedFeats: ['reactive_resistance', 'psychic_refusal']
    };
    const created = createLiveDnD35eActor(baseState, drowDraft, { isPlayer: true, x: 5, y: 5 });
    let state = created.state;
    const actorId = created.entityId;
    // Set innate SR 12 so we can assert exact additive stacking (12 + 2 Reactive Resistance = 14; +2 Psychic Refusal vs mind_affecting = 16)
    const dnd = getDnD35EntityData(state, actorId);
    state = setDnD35EntityData(state, actorId, { ...dnd, spellResistance: 12 });

    const dag = evaluateDnD35eEntityDAG(state, actorId)!;
    const baseRes = resolveEffectiveResistanceAgainstEffect(state, actorId, 'magic', {
      targetModifiers: dag.statModifiers,
      targetSelfTags: dag.selfTags,
      effectTags: ['descriptor:fire']
    });
    expect(baseRes.effectiveResistance).toBe(14);

    const mindRes = resolveEffectiveResistanceAgainstEffect(state, actorId, 'magic', {
      targetModifiers: dag.statModifiers,
      targetSelfTags: dag.selfTags,
      effectTags: ['descriptor:mind_affecting']
    });
    expect(mindRes.effectiveResistance).toBe(16);

    // Voluntary SR toggle via Reactive Resistance uses immediate action and suppresses SR to 0 until next turn
    const lowered = toggleVoluntarySpellResistance(state, actorId, {
      useImmediateAction: true,
      ruleOverrides: dag.ruleOverrides
    });
    expect(lowered.ok).toBe(true);
    expect(lowered.actionUsed).toBe('immediate');

    const suppressedRes = resolveEffectiveResistanceAgainstEffect(lowered.state, actorId, 'magic', {
      targetModifiers: dag.statModifiers,
      targetSelfTags: dag.selfTags
    });
    expect(suppressedRes.effectiveResistance).toBe(0);
    expect(suppressedRes.voluntarilyLowered).toBe(true);

    // Also works via live RulesetContract.resolveUseAbility
    const viaAbility = dnd35eRulesetContract.resolveUseAbility!(state, {
      type: IntentType.UseAbility,
      entityId: actorId,
      effectId: 'dnd35e:lower_spell_resistance'
    });
    expect(viaAbility.success).toBe(true);
  });

  test('B3.10 & B3.11: item CL override (Reckless Wand Wielder / Residual Magic) & Ranged Inspiration range multiplier', () => {
    initRNG(22110);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const baseState = buildGameState(campaign);

    const casterDraft = {
      ...buildClericDraft('Talia', 'pelor', 'LG'),
      selectedFeats: ['reckless_wand_wielder', 'ranged_inspiration']
    };
    const created = createLiveDnD35eActor(baseState, casterDraft, { isPlayer: true, x: 5, y: 5 });
    let state = levelUpActorTo(created.state, created.entityId, 'cleric', 5);
    const actorId = created.entityId;

    // B3.11: Ranged Inspiration doubles pool ability range (30 ft -> 60 ft)
    const scaledRange = resolveEffectivePoolActionRangeFt(state, actorId, 30, ['pool_action:bardic_music']);
    expect(scaledRange).toBe(60);

    // B3.10: Wand / Scroll activation honors item casterLevel + Reckless Wand Wielder (+2 CL, extra charge)
    const [s1, wandId] = spawnItem(state, 'wand_of_magic_missile');
    const inv = getComponent(s1, actorId, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(s1, actorId, { ...inv, items: [...inv.items, wandId] });
    const enemyRes = createLiveDnD35eActor(state, buildClericDraft('Target', 'pelor', 'CE'), {
      isPlayer: false,
      factionId: 'monsters',
      x: 7,
      y: 5
    });
    state = enemyRes.state;
    const targetHpBefore = (getComponent(state, enemyRes.entityId, ComponentType.Fighter) as FighterComponent).hp;

    const afterWand = resolveDnD35eSpellItemEffect(
      state,
      actorId,
      'spell:magic_missile',
      'Wand of Magic Missile',
      enemyRes.entityId,
      { itemEntityId: wandId, itemCategory: 'wand', extraChargesExpended: 1 }
    );
    expect(afterWand).not.toBeNull();
    const targetHpAfter = (getComponent(afterWand!, enemyRes.entityId, ComponentType.Fighter) as FighterComponent).hp;
    expect(targetHpAfter).toBeLessThan(targetHpBefore);

    // Residual Magic records last cast spell for same-spell scroll/wand CL carryover
    state = hydratePreparedSpellSlot(state, actorId, 'cleric', 'cure_light_wounds', 1);
    const [s2, symId] = spawnItem(state, 'silver_holy_symbol');
    const inv2 = getComponent(s2, actorId, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(s2, actorId, { ...inv2, items: [...inv2.items, symId] });
    const slot = getDnD35EntityData(state, actorId).spellbooksByClass?.['cleric']!.preparedSlots.find(
      (s) => s.preparedSpellId === 'cure_light_wounds' && !s.expended
    )!;
    const castRes = executeDnD35eSpellCast(state, actorId, { x: 5, y: 5 }, {
      classId: 'cleric',
      spellId: 'cure_light_wounds',
      slotId: slot.slotId
    });
    expect(castRes.success).toBe(true);
    expect(getDnD35EntityData(castRes.state, actorId).lastCastSpellId).toBe('cure_light_wounds');
  });
});
