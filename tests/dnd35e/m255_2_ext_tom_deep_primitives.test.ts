/**
 * @file Authentic live-pipeline tests for Task 255.2-ext:
 * Tome of Magic Deep Engine Primitives — Negative-Energy Affinity (`energy_affinity.ts`),
 * Unified Crit/Precision Immunity Bypass (`crit_immunity.ts`), Extended Free-Metamagic &
 * Bound-Vestige Lifecycle (`pact_magic.ts` + `spell_cast_helpers.ts`), Reactive Counterspell
 * & Dispel Rewards (`counterspell_interrupt.ts` + `spell_cast_units.ts`), Pool-Funded
 * Skill-for-Roll Substitution (`roll_intervention.ts`), and Bucket A pure-JSON upgrades.
 */

import { describe, expect, it } from 'bun:test';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { applyStatusEffect } from '../../src/systems/status-effect.system.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import {
  applyLevelUpToActor,
  type CharacterCreationDraft
} from '../../src/rulesets/dnd35e/character_builder.ts';
import { executeDnD35eResourcePoolAbility } from '../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import { resolvePrecisionDamageOnHit } from '../../src/rulesets/dnd35e/combat/combat_acf_riders.ts';
import { resolveTargetCritImmunity } from '../../src/rulesets/dnd35e/combat/crit_immunity.ts';
import { resolveActorSavingThrow } from '../../src/rulesets/dnd35e/combat/saving_throw_resolver.ts';
import { isTargetImmuneToCriticalHits } from '../../src/rulesets/dnd35e/combat/strike_shared_phases.ts';
import {
  applyCaptureAndPersistenceRewards,
  commitCounterspellSlotReaction
} from '../../src/rulesets/dnd35e/magic/counterspell_interrupt.ts';
import { hasNegativeEnergyAffinity } from '../../src/rulesets/dnd35e/magic/energy_affinity.ts';
import {
  bindVestige,
  executeVestigeGrantedAbility,
  expelBoundVestige,
  suppressBoundVestige
} from '../../src/rulesets/dnd35e/magic/pact_magic.ts';
import { applyResolvedSpellEffectsToTarget } from '../../src/rulesets/dnd35e/magic/spell_cast_effects.ts';
import { planMetamagicSubstitutions } from '../../src/rulesets/dnd35e/magic/spell_cast_helpers.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import {
  ComponentType,
  type DamageComponent,
  type FighterComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { createLiveDnD35eActor } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildArena(seed = 255290): GameState {
  initRNG(seed);
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  return buildOpenArenaState(campaign, { width: 25, height: 25, playerX: 5, playerY: 5 }).state;
}

function makeDraft(name: string, classId: string, overrides: Partial<CharacterCreationDraft> = {}): CharacterCreationDraft {
  return {
    characterName: name,
    raceId: 'human',
    classId,
    alignment: 'N',
    abilityMethod: 'point_buy',
    pointBuyBudget: 48,
    baseAbilityScores: { str: 12, dex: 14, con: 14, int: 18, wis: 14, cha: 18 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { bluff: 4, concentration: 8, intimidate: 8, knowledge_arcana: 4, truespeak: 10 },
    selectedFeats: ['dodge'],
    knownSpells: [],
    equipmentPackageId: 'martial_vanguard',
    equipmentMode: 'custom',
    customEquipmentItems: [],
    ...overrides
  };
}

function levelUpSequence(stateIn: GameState, entityId: EntityId, classIds: ReadonlyArray<string>): GameState {
  let state = stateIn;
  for (const classId of classIds) {
    const res = applyLevelUpToActor(state, entityId, {
      classId,
      hpMethod: 'average',
      selectedFeats: [],
      addedSkillRanks: {}
    });
    if (!res.success) {
      throw new Error(`levelUpSequence failed on ${classId}: ${res.errorReason ?? 'unknown'}`);
    }
    state = res.state;
  }
  return state;
}

describe('Task 255.2-ext — Tome of Magic Deep Engine Primitives', () => {
  it('Cluster 1: Negative-Energy Affinity SPOC heals Acererak-bound Binder on negative damage and harms on healing', () => {
    const state = buildArena(255291);
    const living = createLiveDnD35eActor(state, makeDraft('Binder', 'binder'), { x: 5, y: 5 });
    const leveled = levelUpSequence(living.state, living.entityId, Array(11).fill('binder'));
    expect(hasNegativeEnergyAffinity(getDnD35EntityData(leveled, living.entityId), [])).toBe(false);

    const bound = bindVestige(leveled, living.entityId, 'acererak', { forcedBindingRoll: 20 });
    expect(bound.success).toBe(true);
    const dag = evaluateDnD35eEntityDAG(bound.state, living.entityId)!;
    expect(hasNegativeEnergyAffinity(dag.dndData, dag.selfTags)).toBe(true);

    // Damage the Acererak-bound Binder, then hit them with a live negative-energy spell -> heals HP!
    const fighter = getComponent(bound.state, living.entityId, ComponentType.Fighter) as FighterComponent;
    const woundedState = addComponent(bound.state, living.entityId, {
      ...fighter,
      hp: Math.max(1, fighter.maxHp - 20)
    });
    const sys = getDnD35SystemContent(woundedState.campaign)!;
    const negSpell = {
      ...sys.spells!['magic_missile']!,
      id: 'test_negative_touch',
      name: 'Test Negative Touch',
      effectUnits: [
        {
          type: 'damage' as const,
          unitId: 'neg_dmg_1',
          targetRole: 'primary_target' as const,
          dice: '2d8',
          damageType: 'negative' as const,
          isNonlethal: false,
          metamagicScalable: true
        }
      ]
    };
    const afterNeg = applyResolvedSpellEffectsToTarget({
      state: woundedState,
      casterId: living.entityId,
      targetId: living.entityId,
      targetPos: { x: 5, y: 5 },
      spell: negSpell,
      units: negSpell.effectUnits,
      saved: false,
      saveResultByUnitId: {},
      casterLevel: 5,
      castId: 'neg_test_1',
      metamagic: {
        slotBump: 0,
        isSilent: false,
        isStill: false,
        isQuickened: false,
        isExtended: false,
        isMaximized: false,
        isEmpowered: false,
        isWidened: false,
        isEnlarged: false,
        hasNonQuickenMetamagic: false
      },
      casterAbilityMod: 4,
      totalBab: 5,
      sysContent: sys
    });
    const healedFighter = getComponent(afterNeg, living.entityId, ComponentType.Fighter) as FighterComponent;
    expect(healedFighter.hp).toBeGreaterThan(fighter.maxHp - 20);

    // Now hit them with a positive-energy healing spell (invertsForUndead: true) -> queues positive damage!
    const cureSpell = sys.spells!['cure_light_wounds']!;
    const afterCure = applyResolvedSpellEffectsToTarget({
      state: afterNeg,
      casterId: living.entityId,
      targetId: living.entityId,
      targetPos: { x: 5, y: 5 },
      spell: cureSpell,
      units: cureSpell.effectUnits,
      saved: false,
      saveResultByUnitId: {},
      casterLevel: 5,
      castId: 'cure_test_1',
      metamagic: {
        slotBump: 0,
        isSilent: false,
        isStill: false,
        isQuickened: false,
        isExtended: false,
        isMaximized: false,
        isEmpowered: false,
        isWidened: false,
        isEnlarged: false,
        hasNonQuickenMetamagic: false
      },
      casterAbilityMod: 4,
      totalBab: 5,
      sysContent: sys
    });
    const queuedDmg = getComponent(afterCure, living.entityId, ComponentType.Damage) as DamageComponent | undefined;
    expect(queuedDmg?.instances.some((d) => d.tags?.includes('positive') || d.amount > 0)).toBe(true);
  });

  it('Cluster 2: Crit & Precision Immunity Bypass SPOC unifies Kas & Gaia across combat checks', () => {
    const state = buildArena(255292);
    const rogue = createLiveDnD35eActor(state, makeDraft('Rogue', 'rogue'), { x: 5, y: 5 });
    const undeadTags = ['type:undead', 'immune:critical_hits'];
    const undeadImm = ['critical_hits'];

    const noBypass = resolveTargetCritImmunity({
      attackerSelfTags: [],
      targetSelfTags: undeadTags,
      targetImmunities: undeadImm,
      mode: 'crit'
    });
    expect(noBypass.effectiveImmune).toBe(true);

    const kasDef = getDnD35SystemContent(rogue.state.campaign)!.vestiges!['kas']!;
    expect(kasDef.grantedTags).toContain('crit_bypass_immune:type:undead');
    expect(kasDef.grantedTags).toContain('sneak_bypass_crit_immune:type:undead');

    const withKas = resolveTargetCritImmunity({
      attackerSelfTags: kasDef.grantedTags,
      targetSelfTags: undeadTags,
      targetImmunities: undeadImm,
      mode: 'crit'
    });
    expect(withKas.bypassed).toBe(true);
    expect(withKas.effectiveImmune).toBe(false);

    const undeadDnd = { ...getDnD35EntityData(rogue.state, rogue.entityId), immunities: undeadImm };
    expect(
      isTargetImmuneToCriticalHits(undeadDnd, undeadTags, { attackerSelfTags: kasDef.grantedTags })
    ).toBe(false);

    const sneak = resolvePrecisionDamageOnHit({
      sneakAttackDice: 2,
      isFlanking: true,
      isTargetDeniedDex: false,
      targetImmuneToCrits: true,
      fortificationNegated: false,
      concealmentMissChance: 0,
      attackerSelfTags: kasDef.grantedTags,
      targetSelfTags: undeadTags
    });
    expect(sneak.sneakAttackQualified).toBe(true);
    expect(sneak.damage).toBeGreaterThan(0);

    const gaiaDef = getDnD35SystemContent(rogue.state.campaign)!.vestiges!['gaia']!;
    for (const t of ['type:aberration', 'type:construct', 'type:ooze', 'type:undead']) {
      expect(gaiaDef.grantedTags).toContain(`crit_bypass_immune:${t}`);
    }
  });

  it('Cluster 3: Anima Mage Vestige Metamagic, Vestige Casting, Exploit Vestige, Suppress & Expel', () => {
    let state = buildArena(255293);
    const created = createLiveDnD35eActor(
      state,
      makeDraft('AnimaMage', 'binder', {
        selectedFeats: ['empower_spell', 'rapid_pact_making']
      }),
      { x: 5, y: 5 }
    );
    const aid: EntityId = created.entityId;
    state = levelUpSequence(created.state, aid, ['binder', 'binder', 'wizard', 'wizard', 'wizard']);
    const preAmDnd = getDnD35EntityData(state, aid);
    state = setDnD35EntityData(state, aid, {
      ...preAmDnd,
      scalingPools: { ...(preAmDnd.scalingPools ?? {}), effective_binder_level: 3 },
      spellbooksByClass: {
        ...(preAmDnd.spellbooksByClass ?? {}),
        wizard: {
          classId: 'wizard',
          castingMode: 'prepared',
          castingTradition: 'arcane',
          casterLevel: 3,
          maxCastableSpellLevel: 2,
          knownSpellIds: ['magic_missile', 'shield'],
          preparedSpellIds: ['magic_missile'],
          spellsPerDay: { '1': 2, '2': 1 },
          preparedSlots: [{ slotId: 'w1_0', spellLevel: 1, preparedSpellId: 'magic_missile', expended: false }]
        }
      }
    });
    state = levelUpSequence(state, aid, ['anima_mage', 'anima_mage', 'anima_mage', 'anima_mage', 'anima_mage']);
    const sys = getDnD35SystemContent(state.campaign)!;

    // Rule #22: vestige_metamagic must be blocked with 0 bound vestiges and NOT consume pool charge
    const vmPoolBefore = (getComponent(state, aid, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
      'vestige_metamagic'
    ]!.current;
    expect(vmPoolBefore).toBeGreaterThanOrEqual(1);
    const vmBlocked = executeDnD35eResourcePoolAbility(state, aid, 'vestige_metamagic');
    expect(vmBlocked.success).toBe(false);
    expect(
      (getComponent(vmBlocked.state, aid, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
        'vestige_metamagic'
      ]!.current
    ).toBe(vmPoolBefore);

    // Invalid exploitAbilityId does not record exploitedAbilityId
    const fakeExploit = bindVestige(state, aid, 'amon', {
      exploitAbilityId: 'nonexistent_ability',
      forcedBindingRoll: 20
    });
    expect(fakeExploit.success).toBe(true);
    expect(getDnD35EntityData(fakeExploit.state, aid).boundVestiges?.[0]?.exploitedAbilityId).toBeUndefined();

    // Bind Amon exploiting fire_breath via Exploit Vestige (-5 check)
    const bound = bindVestige(state, aid, 'amon', {
      rushed: true,
      rapidPact: true,
      exploitAbilityId: 'fire_breath',
      forcedBindingRoll: 20
    });
    expect(bound.success).toBe(true);
    expect(bound.goodPact).toBe(true);
    state = bound.state;

    // Exploited ability is blocked
    const exploitedTry = executeVestigeGrantedAbility(state, aid, 'amon', 'fire_breath');
    expect(exploitedTry.success).toBe(false);

    // Live executePoolAbility('vestige_metamagic') suppresses Amon for 5 rounds & arms anyOwnedMetamagic
    const vmLive = executeDnD35eResourcePoolAbility(state, aid, 'vestige_metamagic');
    expect(vmLive.success).toBe(true);
    expect(evaluateDnD35eEntityDAG(vmLive.state, aid)!.selfTags).not.toContain('vestige:amon');
    const wizBookForVm = getDnD35EntityData(vmLive.state, aid).spellbooksByClass!['wizard']!;
    const vmPlan = planMetamagicSubstitutions(
      vmLive.state,
      aid,
      { classId: 'wizard', spellId: 'magic_missile', metamagicFeatIds: ['empower_spell'] },
      1,
      wizBookForVm,
      sys
    );
    expect(vmPlan.ok).toBe(true);
    expect(vmPlan.slotFreeFeatIds.has('empower_spell')).toBe(true);

    // Suppress bound vestige for 5 rounds hides passive tags from DAG
    const sup = suppressBoundVestige(state, aid, 5, 'amon');
    expect(sup.success).toBe(true);
    const dagWhileSuppressed = evaluateDnD35eEntityDAG(sup.state, aid)!;
    expect(dagWhileSuppressed.selfTags).not.toContain('vestige:amon');

    // Expel non-permanent vestige clears it
    const expelled = expelBoundVestige(state, aid, 'amon', { forcedBindingRoll: 20 });
    expect(expelled.success).toBe(true);
    expect(expelled.expelled).toBe(true);
    expect(getDnD35EntityData(expelled.state, aid).boundVestiges ?? []).toHaveLength(0);

    // Extended freeMetamagicNextSpell: metamagicFeatIds + overrideCastingTime
    state = applyStatusEffect(state, aid, 'vestige_casting_test', 1, aid, undefined, {
      displayName: 'Vestige Casting Test',
      polarity: 'buff',
      freeMetamagicNextSpell: {
        metamagicFeatIds: ['silent_spell', 'still_spell'],
        overrideCastingTime: 'immediate',
        tradition: 'arcane'
      }
    });
    const wizBook = getDnD35EntityData(state, aid).spellbooksByClass!['wizard']!;
    const plan = planMetamagicSubstitutions(
      state,
      aid,
      { classId: 'wizard', spellId: 'magic_missile' },
      1,
      wizBook,
      sys
    );
    expect(plan.ok).toBe(true);
    expect(plan.overrideCastingTime).toBe('immediate');
    expect(plan.slotFreeFeatIds.has('silent_spell')).toBe(true);
    expect(plan.slotFreeFeatIds.has('still_spell')).toBe(true);
  });

  it('Cluster 4: Noctumancer Innate Counterspell, Capture Magic CL bonus & Shadow Persistence immunity', () => {
    let state = buildArena(255294);
    const created = createLiveDnD35eActor(state, makeDraft('Noctumancer', 'wizard'), { x: 5, y: 5 });
    const aid: EntityId = created.entityId;
    state = levelUpSequence(created.state, aid, [
      'wizard',
      'wizard',
      'shadowcaster',
      'shadowcaster',
      'shadowcaster',
      'noctumancer',
      'noctumancer'
    ]);
    const sys = getDnD35SystemContent(state.campaign)!;
    const targetSpell = sys.spells!['magic_missile']!;
    const dnd = getDnD35EntityData(state, aid);
    state = setDnD35EntityData(state, aid, {
      ...dnd,
      actionBudget: createRoundActionBudget({}),
      spellbooksByClass: {
        wizard: {
          classId: 'wizard',
          castingMode: 'prepared',
          castingTradition: 'arcane',
          casterLevel: 5,
          maxCastableSpellLevel: 3,
          knownSpellIds: ['shield', 'magic_missile'],
          preparedSpellIds: ['shield'],
          spellsPerDay: { '1': 2 },
          preparedSlots: [{ slotId: 'w1_0', spellLevel: 1, preparedSpellId: 'shield', expended: false }]
        }
      }
    });
    const rawPool = getComponent(state, aid, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
    expect(rawPool?.pools?.['innate_counterspell']?.current).toBeGreaterThanOrEqual(1);

    const res = commitCounterspellSlotReaction({
      state,
      reactorId: aid,
      targetSpell,
      sysContent: sys
    });
    expect(res.countered).toBe(true);
    const postPool = getComponent(res.state, aid, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(postPool.pools['innate_counterspell']!.current).toBe(0);
    const postStatuses =
      (getComponent(res.state, aid, ComponentType.StatusEffects) as StatusEffectsComponent | undefined)
        ?.activeEffects ?? [];
    expect(postStatuses.some((s) => s.effectId === 'capture_magics_shadow_buff')).toBe(true);

    // Repeat capture_magics_shadow replaces prior modifier instead of stacking infinitely, and Shadow's Persistence grants immuneCapabilityIds blocking follow-up cast
    const withPersistence = applyCaptureAndPersistenceRewards({
      state: res.state,
      actorId: aid,
      capturedSpellIds: [targetSpell.id],
      maxCapturedSpellLevel: 4,
      capturedDisplayName: targetSpell.name,
      ruleOverrides: [
        { ruleKey: 'dispel_capture_cl_bonus', value: true },
        { ruleKey: 'counterspell_grant_spell_immunity', value: true }
      ]
    });
    const captureMods = (getDnD35EntityData(withPersistence, aid).statModifiers ?? []).filter(
      (m) => m.sourcePath === 'status:capture_magics_shadow'
    );
    expect(captureMods).toHaveLength(1);
    expect(captureMods[0]!.value).toBe(2);

    // Verify Shadow's Persistence blocks a live cast of magic_missile on the reactor
    const afterImmuneSpell = applyResolvedSpellEffectsToTarget({
      state: withPersistence,
      casterId: aid,
      targetId: aid,
      targetPos: { x: 5, y: 5 },
      spell: targetSpell,
      units: targetSpell.effectUnits,
      saved: false,
      saveResultByUnitId: {},
      casterLevel: 5,
      castId: 'mm_blocked_1',
      metamagic: {
        slotBump: 0,
        isSilent: false,
        isStill: false,
        isQuickened: false,
        isExtended: false,
        isMaximized: false,
        isEmpowered: false,
        isWidened: false,
        isEnlarged: false,
        hasNonQuickenMetamagic: false
      },
      casterAbilityMod: 4,
      totalBab: 3,
      sysContent: sys
    });
    const blockedDmg = getComponent(afterImmuneSpell, aid, ComponentType.Damage) as DamageComponent | undefined;
    expect(blockedDmg?.instances ?? []).toHaveLength(0);
  });

  it('Cluster 5: Disciple of the Word substitutes Truespeak for Reflex save via roll_intervention SPOC', () => {
    let state = buildArena(255295);
    const created = createLiveDnD35eActor(
      state,
      makeDraft('DotW', 'monk', {
        alignment: 'LN',
        skillRanks: { truespeak: 10, balance: 2, jump: 2, tumble: 2 },
        selectedFeats: ['stunning_fist']
      }),
      { x: 5, y: 5 }
    );
    const aid: EntityId = created.entityId;
    state = levelUpSequence(created.state, aid, [
      'monk',
      'monk',
      'monk',
      'monk',
      'monk',
      'disciple_of_the_word',
      'disciple_of_the_word',
      'disciple_of_the_word',
      'disciple_of_the_word',
      'disciple_of_the_word'
    ]);
    const rawPool = getComponent(state, aid, ComponentType.ResourcePool) as ResourcePoolComponent;
    state = addComponent(state, aid, {
      ...rawPool,
      pools: {
        ...rawPool.pools,
        stunning_fist: { current: 5, max: 5, refreshCycle: 'rest_8h' }
      }
    });
    const beforePool = getComponent(state, aid, ComponentType.ResourcePool) as ResourcePoolComponent;
    const sfBefore = beforePool.pools['stunning_fist']?.current ?? 0;
    expect(sfBefore).toBe(5);

    const saveRes = resolveActorSavingThrow({
      state,
      entityId: aid,
      saveType: 'ref',
      saveModifier: 2,
      dc: 5
    });
    const afterPool = getComponent(saveRes.state, aid, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(afterPool.pools['stunning_fist']!.current).toBe(sfBefore - 1);
  });

  it('Cluster 6: Bucket A JSON parity upgrades are live (child_of_night, master_of_shadow, knight_of_the_sacred_seal, tenebrous_apostate, scion_of_dantalion)', () => {
    const state = buildArena(255296);
    const sys = getDnD35SystemContent(state.campaign)!;
    expect(sys.classes!['child_of_night']!.featureDetails!['con_sustaining_shadow_3']!.grantedTags).toContain(
      'immune:poison'
    );
    expect(sys.classes!['master_of_shadow']!.featureDetails!['mos_cold_immunity']!.grantedTags).toContain(
      'immune:cold'
    );
    expect(
      sys.classes!['knight_of_the_sacred_seal']!.featureDetails!['patron_vestige']!.ruleOverrides?.some(
        (r) => r.ruleKey === 'auto_succeed_patron_binding'
      )
    ).toBe(true);
    expect(
      sys.classes!['tenebrous_apostate']!.featureDetails!['eternal_bondage']!.ruleOverrides?.some(
        (r) => r.ruleKey === 'eternal_bondage'
      )
    ).toBe(true);
    expect(
      sys.classes!['scion_of_dantalion']!.featureDetails!['favored_of_dantalion']!.grantedTags
    ).toContain('patron_vestige:dantalion');
    expect(
      sys.feats!['rapid_pact_making']!.effectBundle?.ruleOverrides?.some((r) => r.ruleKey === 'rapid_pact_making')
    ).toBe(true);
  });
});
