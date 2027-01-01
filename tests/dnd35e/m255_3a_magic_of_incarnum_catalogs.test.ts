/**
 * @file Authentic live-pipeline tests for Task 255.3a:
 * Magic of Incarnum Full Catalogs (67 soulmelds, 10 MoI prestige classes, 4 MoI races),
 * unified `capability_effect_bridge.ts` soulmeld execution, `capability_status_source.ts`
 * `'soulmeld_ability'` projection, `prestige_advancement.ts` `'incarnum'` stacking,
 * and all 8 wired Incarnum base-class features.
 */

import { describe, expect, it } from 'bun:test';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { resolveActiveStatusCapabilitySource } from '../../src/rulesets/dnd35e/capabilities/capability_status_source.ts';
import { onDnD35eStatusEffectExpired } from '../../src/rulesets/dnd35e/cartridge/dnd35e_active_effects.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import {
  applyLevelUpToActor,
  type CharacterCreationDraft
} from '../../src/rulesets/dnd35e/character_builder.ts';
import { executeDnD35eResourcePoolAbility } from '../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import {
  bindActorSoulmeldToChakra,
  computeActorMeldshapingSummary,
  executeSoulmeldGrantedAbility,
  reallocateActorEssentia,
  rebindTotemSoulmeld,
  resolveSoulmeldEssentiaCapacity,
  resolveSoulmeldMeldshaperLevel,
  shapeActorSoulmeld,
  syncActorIncarnumState
} from '../../src/rulesets/dnd35e/magic/incarnum.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { DnD35SoulmeldDefinitionSchema } from '../../src/rulesets/dnd35e/types/system/incarnum_system.types.ts';
import { getEffectiveAllocatedPoints } from '../../src/systems/point_allocation.system.ts';
import { applyStatusEffect } from '../../src/systems/status-effect.system.ts';
import {
  ComponentType,
  type PointAllocationComponent,
  type StatusEffectsComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { createLiveDnD35eActor } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildArena(seed = 255301): GameState {
  initRNG(seed);
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  return buildOpenArenaState(campaign, { width: 25, height: 25, playerX: 5, playerY: 5 }).state;
}

function makeDraft(name: string, classId: string, overrides: Partial<CharacterCreationDraft> = {}): CharacterCreationDraft {
  return {
    characterName: name,
    raceId: 'human',
    classId,
    alignment: 'NG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 48,
    baseAbilityScores: { str: 12, dex: 14, con: 18, int: 18, wis: 14, cha: 14 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { concentration: 8, knowledge_arcana: 8, spellcraft: 8, survival: 8, intimidate: 8 },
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

const MOI_PRCS = [
  'incandescent_champion',
  'incarnum_blade',
  'ironsoul_forgemaster',
  'necrocarnate',
  'sapphire_hierarch',
  'soulcaster',
  'spinemeld_warrior',
  'totem_rager',
  'umbral_disciple',
  'witchborn_binder'
] as const;

const MOI_RACES = ['azurin', 'duskling', 'rilkan', 'skarn'] as const;

describe('Task 255.3a — Magic of Incarnum Full Catalogs, Bridge, 10 PrCs & 4 Races', () => {
  it('Cluster 1: loads & Zod-validates all 67 soulmelds, 10 MoI PrCs & 4 MoI races', () => {
    const state = buildArena(255311);
    const sys = getDnD35SystemContent(state.campaign)!;

    expect(Object.keys(sys.soulmelds ?? {}).length).toBe(67);
    for (const meld of Object.values(sys.soulmelds ?? {})) {
      expect(DnD35SoulmeldDefinitionSchema.safeParse(meld).success).toBe(true);
    }

    for (const prcId of MOI_PRCS) {
      expect(sys.classes[prcId]?.isPrestige).toBe(true);
    }

    for (const raceId of MOI_RACES) {
      const r = sys.races[raceId];
      expect(r?.isPlayableRace).toBe(true);
      expect(r?.essentiaPoolBonus).toBe(1);
    }
  });

  it('Cluster 2: capability_status_source projects soulmeld_ability & executeSoulmeldGrantedAbility runs through bridge', () => {
    let state = buildArena(255312);
    const sys = getDnD35SystemContent(state.campaign)!;
    const meldWithActive = Object.values(sys.soulmelds ?? {}).find(
      (m) =>
        m.classLists.includes('incarnate') &&
        m.grantedAbilities.some((a) => a.requiresBoundChakra === undefined && a.targetScope === 'self')
    );
    expect(meldWithActive).toBeDefined();
    const ability = meldWithActive!.grantedAbilities.find(
      (a) => a.requiresBoundChakra === undefined && a.targetScope === 'self'
    )!;

    const proj = resolveActiveStatusCapabilitySource(
      `soulmeld:${meldWithActive!.id}:${ability.abilityId}`,
      sys
    );
    expect(proj?.capabilityKind).toBe('soulmeld_ability');
    expect(proj?.id).toBe(`${meldWithActive!.id}:${ability.abilityId}`);

    const created = createLiveDnD35eActor(state, makeDraft('IncarnateCaster', 'incarnate'), { x: 5, y: 5 });
    state = created.state;
    const aid = created.entityId;
    const shaped = shapeActorSoulmeld(state, aid, meldWithActive!.id);
    expect(shaped.success).toBe(true);
    const exec = executeSoulmeldGrantedAbility(shaped.state, aid, meldWithActive!.id, ability.abilityId);
    expect(exec.success).toBe(true);

    // Antimagic field suppresses soulmeld granted abilities (Su/Sp)
    const amfEntityId = 99001 as EntityId;
    let amfState: GameState = {
      ...shaped.state,
      entities: [...shaped.state.entities, amfEntityId]
    };
    amfState = addComponent(amfState, amfEntityId, { type: ComponentType.Position, x: 5, y: 5 });
    amfState = addComponent(amfState, amfEntityId, {
      type: ComponentType.Field,
      fieldType: 'antimagic_field',
      duration: 10,
      damagePerTurn: 0,
      suppressesMagic: true
    });
    const amfBlocked = executeSoulmeldGrantedAbility(amfState, aid, meldWithActive!.id, ability.abilityId);
    expect(amfBlocked.success).toBe(false);
  });

  it('Cluster 3: prestige_advancement stacks Incarnum PrCs end-to-end and StatModifiers boost essentia_capacity', () => {
    const state = buildArena(255313);
    const sys = getDnD35SystemContent(state.campaign)!;
    const created = createLiveDnD35eActor(
      state,
      makeDraft('AzurinInc', 'incarnate', {
        raceId: 'azurin',
        skillRanks: { concentration: 8, knowledge_arcana: 8, spellcraft: 8, survival: 8, intimidate: 8 }
      }),
      { x: 5, y: 5 }
    );
    // Level Incarnate 1 -> 3, then Wizard 1 -> 3, then Soulcaster 1 (dual arcane + incarnum PrC)
    let leveled = levelUpSequence(created.state, created.entityId, ['incarnate', 'incarnate']);
    const dndInc3 = getDnD35EntityData(leveled, created.entityId);
    const summaryInc3 = computeActorMeldshapingSummary(dndInc3, sys);
    // Azurin (+1) + Incarnate Lv3 (3) = 4 essentia
    expect(summaryInc3.totalEssentia).toBe(4);
    expect(summaryInc3.maxShapedSoulmelds).toBe(3);

    // Advance into Soulcaster PrC (requires 2nd-level arcane spells + soulmelds)
    leveled = levelUpSequence(leveled, created.entityId, ['wizard', 'wizard', 'wizard', 'soulcaster']);
    const dndSoulcaster = getDnD35EntityData(leveled, created.entityId);
    const summarySoulcaster = computeActorMeldshapingSummary(dndSoulcaster, sys);
    // Effective Incarnate meldshaper level = 3 + 1 (Soulcaster Lv1) = 4 -> Incarnate Lv4 has 4 essentia + 1 Azurin = 5
    expect(summarySoulcaster.totalEssentia).toBe(5);
    expect(summarySoulcaster.maxShapedSoulmelds).toBe(4);

    // Untyped global + meld-scoped capacity bonuses stack cleanly via resolveTypedModifiers
    const capBase = resolveSoulmeldEssentiaCapacity('crystal_helm', summarySoulcaster, undefined);
    const capBoosted = resolveSoulmeldEssentiaCapacity('crystal_helm', summarySoulcaster, undefined, [
      { targetStat: 'essentia_capacity', value: 1, bonusType: 'untyped', sourceId: 'cap1', sourcePath: 'cap1' },
      { targetStat: 'essentia_capacity', value: 1, bonusType: 'untyped', sourceId: 'cap2', sourcePath: 'cap2' },
      {
        targetStat: 'essentia_capacity:crystal_helm',
        value: 1,
        bonusType: 'untyped',
        sourceId: 'focus',
        sourcePath: 'focus'
      }
    ]);
    expect(capBoosted).toBe(capBase + 3);
  });

  it('Cluster 4: All 8 wired M255.3 Incarnum base-class features carry active mechanics & Soulborn alignment defense', () => {
    let state = buildArena(255314);
    const sys = getDnD35SystemContent(state.campaign)!;
    const inc = sys.classes['incarnate']!.featureDetails!;
    expect(inc['expanded_soulmeld_capacity_1']!.modifiers?.some((m) => m.target === 'essentia_capacity:list:incarnate')).toBe(true);
    expect(inc['expanded_soulmeld_capacity_2']!.modifiers?.some((m) => m.target === 'essentia_capacity:list:incarnate')).toBe(true);
    expect(inc['perfect_meldshaper']!.resourcePool?.poolAction?.kind).toBe('essentia_capacity_override');
    expect(inc['rapid_meldshaping']!.resourcePool?.poolAction?.kind).toBe('reshape_soulmeld');

    const sb = sys.classes['soulborn']!.featureDetails!;
    expect(sb['incarnum_defense']!.grantedTagsByAlignment?.['LG']).toContain('immune:fear');
    expect(sb['incarnum_defense']!.grantedTagsByAlignment?.['CG']).toContain('immune:paralysis');
    expect(sb['incarnum_defense']!.grantedTagsByAlignment?.['LE']).toContain('immune:exhaustion');
    expect(sb['incarnum_defense']!.grantedTagsByAlignment?.['CE']).toContain('immune:ability_penalty');
    expect(sb['share_incarnum_defense']!.resourcePool?.poolAction?.kind).toBe('aoe_ally_buff');

    const tot = sys.classes['totemist']!.featureDetails!;
    expect(tot['totem_chakra_bind']!.ruleOverrides?.some((r) => r.ruleKey === 'totem_chakra_bind_unlocked')).toBe(true);
    expect(tot['rebind_totem_soulmeld']!.resourcePool?.poolAction?.kind).toBe('rebind_chakra_soulmeld');

    // Live CG Soulborn gets immune:paralysis (NOT immune:fear) and shares it with an adjacent ally at Lv9
    const sbCreated = createLiveDnD35eActor(
      state,
      makeDraft('CGSoulborn', 'soulborn', { alignment: 'CG' }),
      { x: 5, y: 5 }
    );
    state = levelUpSequence(sbCreated.state, sbCreated.entityId, Array(8).fill('soulborn'));
    const sbDag = evaluateDnD35eEntityDAG(state, sbCreated.entityId)!;
    expect(sbDag.selfTags).toContain('immune:paralysis');
    expect(sbDag.selfTags).not.toContain('immune:fear');

    const allyCreated = createLiveDnD35eActor(state, makeDraft('AdjacentAlly', 'fighter', { alignment: 'CG' }), {
      x: 6,
      y: 5
    });
    state = allyCreated.state;
    const sharedRes = executeDnD35eResourcePoolAbility(state, sbCreated.entityId, 'share_incarnum_defense');
    expect(sharedRes.success).toBe(true);
    const allyStatus = getComponent(sharedRes.state, allyCreated.entityId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    const sharedEff = allyStatus?.activeEffects.find((e) => e.effectId === 'share_incarnum_defense_active');
    expect(sharedEff?.grantedTags).toContain('immune:paralysis');
    expect(sharedEff?.grantedTags).not.toContain('immune:fear');
  });

  it('Cluster 5: Temporary essentia_pool & essentia_capacity buffs sync, stack, clamp on expiry, and Perfect Meldshaper maximizes all melds', () => {
    let state = buildArena(255315);
    const created = createLiveDnD35eActor(state, makeDraft('TempEssIncarnate', 'incarnate'), { x: 5, y: 5 });
    state = created.state;
    const aid = created.entityId;

    // Shape two Incarnate soulmelds
    const s1 = shapeActorSoulmeld(state, aid, 'crystal_helm');
    expect(s1.success).toBe(true);
    const s2 = shapeActorSoulmeld(s1.state, aid, 'impulse_boots');
    expect(s2.success).toBe(true);
    state = s2.state;

    const basePool = (getComponent(state, aid, ComponentType.PointAllocation) as PointAllocationComponent).pools['essentia']!;
    expect(basePool.totalPoints).toBe(1); // Incarnate Lv1 base essentia
    expect(basePool.capacityByReceptacle['crystal_helm']).toBe(1);

    // Apply a temporary spell buff granting +3 essentia_pool and +2 essentia_capacity (two +1 untyped mods)
    const buffSourcePath = 'spell:soul_boon';
    const dnd = getDnD35EntityData(state, aid);
    state = setDnD35EntityData(state, aid, {
      ...dnd,
      statModifiers: [
        ...(dnd.statModifiers ?? []),
        {
          targetStat: 'essentia_pool',
          value: 3,
          bonusType: 'untyped',
          sourceId: 'soul_boon_pool',
          sourcePath: `${buffSourcePath}/pool`
        },
        {
          targetStat: 'essentia_capacity',
          value: 1,
          bonusType: 'untyped',
          sourceId: 'cap_boost_a',
          sourcePath: `${buffSourcePath}/cap_a`
        },
        {
          targetStat: 'essentia_capacity',
          value: 1,
          bonusType: 'untyped',
          sourceId: 'cap_boost_b',
          sourcePath: `${buffSourcePath}/cap_b`
        }
      ]
    });
    state = applyStatusEffect(state, aid, 'soul_boon_active', 5, aid, undefined, {
      sourcePath: buffSourcePath,
      polarity: 'buff'
    });
    state = syncActorIncarnumState(state, aid);

    const boostedPool = (getComponent(state, aid, ComponentType.PointAllocation) as PointAllocationComponent).pools['essentia']!;
    expect(boostedPool.totalPoints).toBe(4); // 1 base + 3 temp
    expect(boostedPool.capacityByReceptacle['crystal_helm']).toBe(3); // 1 base + 1 + 1 stacked untyped

    // Invest 3 essentia into crystal_helm
    const allocRes = reallocateActorEssentia(state, aid, { crystal_helm: 3 });
    expect(allocRes.success).toBe(true);
    state = allocRes.state;

    // Expire the buff -> onDnD35eStatusEffectExpired revokes modifiers AND syncs/clamps essentia pool!
    const statusComp = getComponent(state, aid, ComponentType.StatusEffects) as StatusEffectsComponent;
    const boonEffect = statusComp.activeEffects.find((e) => e.effectId === 'soul_boon_active')!;
    state = addComponent(state, aid, {
      type: ComponentType.StatusEffects,
      activeEffects: statusComp.activeEffects.filter((e) => e.effectId !== 'soul_boon_active')
    });
    state = onDnD35eStatusEffectExpired(state, aid, boonEffect);

    const postExpiryPool = (getComponent(state, aid, ComponentType.PointAllocation) as PointAllocationComponent).pools['essentia']!;
    expect(postExpiryPool.totalPoints).toBe(1);
    expect(postExpiryPool.capacityByReceptacle['crystal_helm']).toBe(1);
    expect(postExpiryPool.allocations['crystal_helm']).toBe(1); // Clamped from 3 -> 1

    // Activate Perfect Meldshaper (Lv20 Incarnate) -> all shaped soulmelds treated at full capacity
    state = levelUpSequence(state, aid, Array(19).fill('incarnate'));
    const pmRes = executeDnD35eResourcePoolAbility(state, aid, 'perfect_meldshaper');
    expect(pmRes.success).toBe(true);
    const pmPool = (getComponent(pmRes.state, aid, ComponentType.PointAllocation) as PointAllocationComponent).pools['essentia']!;
    expect(getEffectiveAllocatedPoints(pmPool, 'crystal_helm', pmRes.state.globalTurn)).toBe(
      pmPool.capacityByReceptacle['crystal_helm']
    );
    expect(getEffectiveAllocatedPoints(pmPool, 'impulse_boots', pmRes.state.globalTurn)).toBe(
      pmPool.capacityByReceptacle['impulse_boots']
    );
  });

  it('Cluster 6: Totemist rebindTotemSoulmeld atomically rebinds the Totem chakra', () => {
    let state = buildArena(255316);
    const created = createLiveDnD35eActor(state, makeDraft('TotemRebinder', 'totemist'), { x: 5, y: 5 });
    state = levelUpSequence(created.state, created.entityId, ['totemist']); // Lv2 unlocks totem chakra
    const aid = created.entityId;

    const s1 = shapeActorSoulmeld(state, aid, 'girallon_arms');
    expect(s1.success).toBe(true);
    const s2 = shapeActorSoulmeld(s1.state, aid, 'blink_shirt');
    expect(s2.success).toBe(true);
    const b1 = bindActorSoulmeldToChakra(s2.state, aid, 'girallon_arms', 'totem');
    expect(b1.success).toBe(true);
    expect(getDnD35EntityData(b1.state, aid).boundSoulmelds?.['totem']).toBe('girallon_arms');

    const rebindRes = rebindTotemSoulmeld(b1.state, aid, 'blink_shirt');
    expect(rebindRes.success).toBe(true);
    expect(getDnD35EntityData(rebindRes.state, aid).boundSoulmelds?.['totem']).toBe('blink_shirt');
  });

  it('Cluster 7: Multiclass Meldshapers (MoI p. 20) enforce per-class quotas, global CON-10 cap, per-class ML, and list-scoped capacity', () => {
    let state = buildArena(255317);
    const sys = getDnD35SystemContent(state.campaign)!;

    // 1. Incarnate 1 / Totemist 1 (CON 18 -> cap 8): 2 Incarnate + 2 Totemist slots (NOT 3 Totemist)
    const multi = createLiveDnD35eActor(state, makeDraft('MultiMeld', 'incarnate'), { x: 5, y: 5 });
    state = levelUpSequence(multi.state, multi.entityId, ['totemist']);
    const aid = multi.entityId;
    const summary = computeActorMeldshapingSummary(getDnD35EntityData(state, aid), sys);
    expect(summary.shapedLimitByClassList['incarnate']).toBe(2);
    expect(summary.shapedLimitByClassList['totemist']).toBe(2);
    expect(summary.maxShapedSoulmelds).toBe(4);
    expect(summary.totalEssentia).toBe(2); // Incarnate Lv1 (1) + Totemist Lv1 (1)

    // Shape 2 Totemist-only melds -> succeeds; 3rd Totemist-only meld -> blocked by per-class quota!
    const totemOnlyMelds = Object.values(sys.soulmelds ?? {})
      .filter((m) => m.classLists.length === 1 && m.classLists[0] === 'totemist')
      .slice(0, 3);
    expect(totemOnlyMelds.length).toBe(3);
    const t1 = shapeActorSoulmeld(state, aid, totemOnlyMelds[0]!.id);
    expect(t1.success).toBe(true);
    const t2 = shapeActorSoulmeld(t1.state, aid, totemOnlyMelds[1]!.id);
    expect(t2.success).toBe(true);
    const t3 = shapeActorSoulmeld(t2.state, aid, totemOnlyMelds[2]!.id);
    expect(t3.success).toBe(false);

    // 2. Global CON-10 cap: CON 12 (cap 2) Incarnate 1 / Totemist 1 gets maxShapedSoulmelds = 2 (NOT 4)
    const lowCon = createLiveDnD35eActor(
      state,
      makeDraft('LowConMulti', 'incarnate', {
        baseAbilityScores: { str: 12, dex: 12, con: 12, int: 12, wis: 12, cha: 12 }
      }),
      { x: 7, y: 5 }
    );
    const lowConMulti = levelUpSequence(lowCon.state, lowCon.entityId, ['totemist']);
    const lowConSummary = computeActorMeldshapingSummary(getDnD35EntityData(lowConMulti, lowCon.entityId), sys);
    expect(lowConSummary.maxShapedSoulmelds).toBe(2);

    // 3. Per-class Meldshaper Level & Incarnate list-scoped Expanded Soulmeld Capacity
    // Level MultiMeld to Incarnate 3 / Totemist 1 / Fighter 2 (total HD = 6, Incarnate ML = 3, Totemist ML = 1)
    const leveled = levelUpSequence(t2.state, aid, ['incarnate', 'incarnate', 'fighter', 'fighter']);
    const leveledDnd = getDnD35EntityData(leveled, aid);
    const leveledSummary = computeActorMeldshapingSummary(leveledDnd, sys);
    expect(leveledSummary.totalHd).toBe(6);
    expect(leveledSummary.meldshaperLevelByClassList['incarnate']).toBe(3);
    expect(leveledSummary.meldshaperLevelByClassList['totemist']).toBe(1);

    const incOnlyMeld = Object.values(sys.soulmelds ?? {}).find(
      (m) => m.classLists.length === 1 && m.classLists[0] === 'incarnate'
    )!;
    const totOnlyMeld = totemOnlyMelds[0]!;
    expect(resolveSoulmeldMeldshaperLevel(incOnlyMeld, leveledSummary)).toBe(3);
    expect(resolveSoulmeldMeldshaperLevel(totOnlyMeld, leveledSummary)).toBe(1);

    // Incarnate Lv3 Expanded Soulmeld Capacity (+1) applies to incarnate melds, NOT totemist-only melds!
    const incCap = resolveSoulmeldEssentiaCapacity(
      incOnlyMeld.id,
      leveledSummary,
      undefined,
      leveledDnd.statModifiers,
      incOnlyMeld.classLists
    );
    const totCap = resolveSoulmeldEssentiaCapacity(
      totOnlyMeld.id,
      leveledSummary,
      undefined,
      leveledDnd.statModifiers,
      totOnlyMeld.classLists
    );
    expect(incCap).toBe(leveledSummary.baseEssentiaCapacity + 1);
    expect(totCap).toBe(leveledSummary.baseEssentiaCapacity);
  });
});
