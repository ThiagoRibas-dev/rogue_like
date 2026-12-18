import { describe, expect, test } from 'bun:test';
import { refreshResourcePools } from '../../src/core/ecs/ecs_lifecycle.ts';
import { addComponent, createEntity, getComponent, getPlayerEntityId } from '../../src/core/ecs/ecs_core.ts';
import { applyCharacterCreationToPlayer } from '../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { applyLevelUpToActor } from '../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { processDnD35eDamage } from '../../src/rulesets/dnd35e/cartridge/dnd35e_damage_processor.ts';
import { resolveDnD35eMeleeAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { executeCombatStrikeExchange } from '../../src/rulesets/dnd35e/combat/combat_exchange_pipeline.ts';
import { executeDnD35eResourcePoolAbility } from '../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import { pruneExpiredStolenArcana } from '../../src/rulesets/dnd35e/combat/steal_arcana_state.ts';
import { DND35E_CP_PER_GP } from '../../src/rulesets/dnd35e/currency.ts';
import {
  DND35E_INCARNUM_KEY,
  DND35E_RITUAL_TAG,
  DND35E_STEAL_ARCANA_TAG,
  DND35E_TAINT_TAG
} from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { executeItemConstruction } from '../../src/rulesets/dnd35e/equipment/item_construction.ts';
import { syncActorResourcePoolsComponent } from '../../src/rulesets/dnd35e/level_ledger.ts';
import {
  bindActorSoulmeldToChakra,
  reallocateActorEssentia,
  shapeActorSoulmeld,
  syncActorIncarnumState
} from '../../src/rulesets/dnd35e/magic/incarnum.ts';
import { executePsionicPower } from '../../src/rulesets/dnd35e/magic/psionics_resolver.ts';
import { applyEightHourRestToActor } from '../../src/rulesets/dnd35e/magic/rest_recovery.ts';
import { executeDnD35eSpellCast } from '../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { applyTaintDelta } from '../../src/rulesets/dnd35e/magic/taint.ts';
import { resolveActorTaintSummary } from '../../src/rulesets/dnd35e/magic/taint_summary.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { applyCreatureTemplate } from '../../src/rulesets/dnd35e/templates.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { addEntityCurrency } from '../../src/systems/currency.system.ts';
import { buildAnatomyEquipmentSlots, processUnequipItemIntent } from '../../src/systems/inventory/equipment_slots.ts';
import { runActorTurnStart } from '../../src/systems/lifecycle.system.ts';
import { getTurnsPerDay } from '../../src/systems/world_clock.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type InventoryComponent,
  type PointAllocationComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TagsComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const campaign = loadCampaignFromDisk('dnd35e-crypt');
const sys = getDnD35SystemContent(campaign)!;

function createLiveActor(
  state: GameState,
  entityId: EntityId,
  params: {
    readonly classId: string;
    readonly pos?: { readonly x: number; readonly y: number };
    readonly factionId?: string;
    readonly abilityScores?: { str: number; dex: number; con: number; int: number; wis: number; cha: number };
    readonly skillRanks?: Record<string, number>;
    readonly feats?: string[];
    readonly knownSpells?: string[];
    readonly xp?: number;
  }
): GameState {
  let s = addComponent(state, entityId, {
    type: ComponentType.Fighter,
    hp: 30,
    maxHp: 30,
    attack: 0,
    defense: 0,
    xp: params.xp ?? 0,
    xpGiven: 0
  });
  s = addComponent(s, entityId, { type: ComponentType.Equipment, slots: buildAnatomyEquipmentSlots('humanoid_biped') });
  s = addComponent(s, entityId, { type: ComponentType.Inventory, items: [], baseCapacity: 40, currencyBalance: 0 });
  s = addComponent(s, entityId, { type: ComponentType.StatusEffects, activeEffects: [] });
  s = applyCharacterCreationToPlayer(s, entityId, {
    raceId: 'human',
    classId: params.classId,
    alignment: 'NG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 32,
    baseAbilityScores: params.abilityScores ?? { str: 14, dex: 16, con: 14, int: 14, wis: 14, cha: 16 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: params.skillRanks ?? {},
    selectedFeats: params.feats ?? [],
    knownSpells: params.knownSpells ?? []
  });
  if (params.pos) {
    s = addComponent(s, entityId, { type: ComponentType.Position, x: params.pos.x, y: params.pos.y });
  }
  if (params.factionId) {
    s = addComponent(s, entityId, { type: ComponentType.Faction, factionId: params.factionId });
    if (params.factionId !== 'player') {
      s = addComponent(s, entityId, { type: ComponentType.Attitude, attitude: 'hostile' });
    }
  }
  return s;
}

describe('Milestone 221C-B Part 2 — Batch 6 Gaps 10–14 Live Pipelines', () => {
  test('Gap 10 (Taint Subsystem): Pure Soul immunity, pre-taint thresholds, CHA undead gate, Tainted Fury, and Detect/Dispel Taint', () => {
    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    const [s2, npcId] = createEntity(state);
    state = createLiveActor(s2, pid, {
      classId: 'cleric',
      pos: { x: 5, y: 5 },
      factionId: 'player',
      abilityScores: { str: 14, dex: 10, con: 10, int: 12, wis: 14, cha: 14 },
      skillRanks: { concentration: 20 },
      knownSpells: ['detect_taint', 'dispel_taint']
    });
    state = createLiveActor(state, npcId, {
      classId: 'fighter',
      pos: { x: 5, y: 6 },
      factionId: 'monsters',
      feats: ['pure_soul']
    });

    // Pure Soul actor blocks Touch of Taint
    const immuneRes = applyTaintDelta(state, npcId, { axis: 'both', delta: 3 });
    expect(immuneRes.blockedByImmunity).toBe(true);
    expect(immuneRes.nextCorruption).toBe(0);

    // Non-immune actor reaches mild (+1) and moderate (con 10 => floor(10/2)=5) thresholds, emits `tainted`
    state = applyTaintDelta(state, pid, { axis: 'corruption', delta: 5 }).state;
    state = applyTaintDelta(state, pid, { axis: 'depravity', delta: 1 }).state;
    const dag = evaluateDnD35eEntityDAG(state, pid)!;
    expect(dag.selfTags).toContain(DND35E_TAINT_TAG.Tainted);
    expect(dag.selfTags).toContain(`${DND35E_TAINT_TAG.CorruptionPrefix}moderate`);
    expect(dag.selfTags).toContain(`${DND35E_TAINT_TAG.DepravityPrefix}mild`);
    // Moderate corruption penalizes CON by -2 cleanly
    expect(dag.dagResult.effectiveAbilities.con.base).toBe(8);

    // Undead uses pre-taint CHA instead of CON/WIS
    const undeadSummary = resolveActorTaintSummary(
      { ...getDnD35EntityData(state, pid), creatureType: 'undead', abilityScores: { ...getDnD35EntityData(state, pid).abilityScores, cha: { base: 18, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 } } }
    );
    expect(undeadSummary.thresholds.corruptionAbility).toBe('cha');
    expect(undeadSummary.thresholds.depravityAbility).toBe('cha');
    expect(undeadSummary.thresholds.moderateCorruptionMin).toBe(9);

    // Level up Cleric to 7 first, then inflict taint on taintedNpcId and run detect/dispel live!
    for (let lvl = 2; lvl <= 7; lvl++) {
      state = applyLevelUpToActor(state, pid, { classId: 'cleric', hpMethod: 'average', addedSkillRanks: {}, selectedFeats: [] }).state;
    }
    const casterDnd = getDnD35EntityData(state, pid);
    const clericBook = casterDnd.spellbooksByClass?.['cleric'];
    expect(clericBook).toBeDefined();
    state = setDnD35EntityData(state, pid, {
      ...casterDnd,
      spellbooksByClass: {
        ...casterDnd.spellbooksByClass,
        cleric: {
          ...clericBook!,
          preparedSpellIds: ['detect_taint', 'dispel_taint'],
          preparedSlots: [
            { spellLevel: 1, slotKind: 'general', preparedSpellId: 'detect_taint', expended: false },
            { spellLevel: 4, slotKind: 'general', preparedSpellId: 'dispel_taint', expended: false }
          ]
        }
      }
    });
    const [s3, taintedNpcId] = createEntity(state);
    state = createLiveActor(s3, taintedNpcId, {
      classId: 'fighter',
      pos: { x: 6, y: 6 },
      factionId: 'monsters',
      feats: ['tainted_fury']
    });
    state = applyTaintDelta(state, taintedNpcId, { axis: 'corruption', delta: 3 }).state;
    const furyRes = executeDnD35eResourcePoolAbility(state, taintedNpcId, 'tainted_fury');
    expect(furyRes.success).toBe(true);
    state = furyRes.state;
    const furyDag = evaluateDnD35eEntityDAG(state, taintedNpcId)!;
    expect(furyDag.dndData.taint?.corruption).toBe(4);
    expect(furyDag.dagResult.effectiveAbilities.str.base).toBeGreaterThanOrEqual(14 + 4);

    const detectCast = executeDnD35eSpellCast(state, pid, { x: 6, y: 6 }, { spellId: 'detect_taint', classId: 'cleric' });
    expect(detectCast.success).toBe(true);
    expect(detectCast.state.messages.some((m) => m.text.includes('Detect Taint: Detected'))).toBe(true);
    const dispelCast = executeDnD35eSpellCast(detectCast.state, pid, { x: 6, y: 6 }, { spellId: 'dispel_taint', classId: 'cleric' });
    expect(dispelCast.success).toBe(true);
    expect(getDnD35EntityData(dispelCast.state, taintedNpcId).taint!.corruption).toBeLessThan(4);
  });

  test('Gaps 11 & 12 (Soulknife Mind Blade, Incarnum Locks, Psycarnum Infusion & Rapid Meldshaping)', () => {
    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    const [s2, foeId] = createEntity(state);
    state = createLiveActor(s2, pid, {
      classId: 'soulknife',
      pos: { x: 5, y: 5 },
      factionId: 'player',
      feats: ['two_weapon_fighting', 'two_bladed_mind_blade', 'psycarnum_blade', 'psycarnum_infusion']
    });
    state = createLiveActor(state, foeId, { classId: 'fighter', pos: { x: 5, y: 6 }, factionId: 'monsters' });
    // Level Soulknife to L3 for Psychic Strike +1d8 and unequip starting weapon so Mind Blade fills empty hand
    state = applyLevelUpToActor(state, pid, { classId: 'soulknife', hpMethod: 'average', addedSkillRanks: {}, selectedFeats: [] }).state;
    state = applyLevelUpToActor(state, pid, { classId: 'soulknife', hpMethod: 'average', addedSkillRanks: {}, selectedFeats: [] }).state;
    state = processUnequipItemIntent(state, pid, 'hand_1').state;

    // Materialize Mind Blade -> Twin Blades enabled via Two-Bladed Mind Blade
    const matRes = executeDnD35eResourcePoolAbility(state, pid, 'manifest_mind_blade');
    expect(matRes.success).toBe(true);
    state = matRes.state;
    const mwDag = evaluateDnD35eEntityDAG(state, pid)!;
    expect(mwDag.selfTags).toContain(DND35E_INCARNUM_KEY.MindBladeWeaponTag);
    expect(mwDag.attackRoutine.strikes.some((st) => st.attackSource === 'manufactured_offhand')).toBe(true);

    // Charge Psychic Strike (+1d8) and discharge on hit
    const chgRes = executeDnD35eResourcePoolAbility(state, pid, 'psychic_strike');
    expect(chgRes.success).toBe(true);
    state = chgRes.state;
    expect(getDnD35EntityData(state, pid).manifestedWeapon?.psychicStrikeCharged).toBe(true);
    state = runActorTurnStart({ ...state, globalTurn: state.globalTurn + 1 }, pid);
    const hitRes = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: pid, defenderId: foeId },
      { forcedAttackRoll: 18 }
    );
    expect(hitRes.success).toBe(true);
    expect(getDnD35EntityData(hitRes.state, pid).manifestedWeapon?.psychicStrikeCharged).toBe(false);

    // Allocate 1 essentia into locked feat:psycarnum_blade -> locks downward reallocation until rest
    state = syncActorIncarnumState(hitRes.state, pid);
    const essAlloc = reallocateActorEssentia(state, pid, { 'feat:psycarnum_blade': 1 });
    expect(essAlloc.success).toBe(true);
    state = essAlloc.state;
    const pCompLocked = getComponent(state, pid, ComponentType.PointAllocation) as PointAllocationComponent;
    expect(pCompLocked.pools[DND35E_INCARNUM_KEY.EssentiaPoolId]?.lockedReceptacleIds).toContain('feat:psycarnum_blade');
    const reduceLocked = reallocateActorEssentia(state, pid, { 'feat:psycarnum_blade': 0 });
    expect(reduceLocked.success).toBe(false);

    // Rest clears lockedReceptacleIds
    state = { ...state, globalTurn: state.globalTurn + 1 };
    state = setDnD35EntityData(state, pid, { ...getDnD35EntityData(state, pid), actionBudget: undefined });
    const rested = applyEightHourRestToActor(state, pid).state;
    const pCompRested = getComponent(rested, pid, ComponentType.PointAllocation) as PointAllocationComponent;
    expect(pCompRested.pools[DND35E_INCARNUM_KEY.EssentiaPoolId]?.lockedReceptacleIds ?? []).toHaveLength(0);

    // Psycarnum Infusion sets 1-round effectivePointOverrides to full capacity
    state = syncActorIncarnumState(rested, pid);
    const infRes = executeDnD35eResourcePoolAbility(state, pid, 'psycarnum_infusion', { receptacleId: 'feat:psycarnum_blade' });
    expect(infRes.success).toBe(true);
    const infDag = evaluateDnD35eEntityDAG(infRes.state, pid)!;
    const essDiceMod = infDag.statModifiers?.find((m) => m.targetStat === 'manifested_weapon_essentia_dice');
    expect(essDiceMod?.value).toBeGreaterThanOrEqual(1);

    // Gap 12: Totemist + Rapid Meldshaping dry-run rejects invalid reshape; valid reshape marks rapidShaped & blocks chakra bind until rest
    let tState = buildGameState(campaign);
    const tid = getPlayerEntityId(tState)!;
    tState = createLiveActor(tState, tid, {
      classId: 'totemist',
      pos: { x: 2, y: 2 },
      factionId: 'player',
      abilityScores: { str: 14, dex: 12, con: 16, int: 10, wis: 12, cha: 10 },
      feats: ['rapid_meldshaping']
    });
    tState = applyLevelUpToActor(tState, tid, { classId: 'totemist', hpMethod: 'average', addedSkillRanks: {}, selectedFeats: [] }).state;
    const totemMelds = Object.values(sys.soulmelds).filter((m) => m.classLists.includes('totemist'));
    const meldA = totemMelds[0]!.id;
    const meldB = totemMelds.find((m) => m.id !== meldA && m.chakras.includes('totem'))!.id;
    tState = shapeActorSoulmeld(tState, tid, meldA).state;

    // Invalid reshape preserves rapid_meldshaping pool charge
    const badReshape = executeDnD35eResourcePoolAbility(tState, tid, 'rapid_meldshaping', {
      unshapeMeldId: 'nonexistent_meld',
      shapeMeldId: meldB
    });
    expect(badReshape.success).toBe(false);
    const prePools = getComponent(badReshape.state, tid, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(prePools.pools['rapid_meldshaping']?.current).toBe(1);

    // Valid reshape spends charge, swaps meldA -> meldB, and blocks totem chakra bind until 8h rest
    const goodReshape = executeDnD35eResourcePoolAbility(badReshape.state, tid, 'rapid_meldshaping', {
      unshapeMeldId: meldA,
      shapeMeldId: meldB
    });
    expect(goodReshape.success).toBe(true);
    expect(getDnD35EntityData(goodReshape.state, tid).shapedSoulmelds).toContain(meldB);
    expect(getDnD35EntityData(goodReshape.state, tid).rapidShapedSoulmeldIds).toContain(meldB);
    const blockedBind = bindActorSoulmeldToChakra(goodReshape.state, tid, meldB, 'totem');
    expect(blockedBind.success).toBe(false);
    const afterRestTotem = applyEightHourRestToActor(goodReshape.state, tid).state;
    expect(bindActorSoulmeldToChakra(afterRestTotem, tid, meldB, 'totem').success).toBe(true);
  });

  test('Gap 13 (Spellthief & Psithief): 0d6 remaining sneak still steals & casts Wizard spell and Psion power until 1h expiry', () => {
    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    const [s2, wizId] = createEntity(state);
    const [s3, psionId] = createEntity(s2);
    state = createLiveActor(s3, pid, {
      classId: 'spellthief',
      pos: { x: 5, y: 5 },
      factionId: 'player',
      feats: ['psithief']
    });
    state = createLiveActor(state, wizId, {
      classId: 'wizard',
      pos: { x: 5, y: 6 },
      factionId: 'monsters',
      knownSpells: ['magic_missile']
    });
    state = createLiveActor(state, psionId, {
      classId: 'fighter',
      pos: { x: 6, y: 5 },
      factionId: 'monsters'
    });
    const phrenicTemplate = sys.templates?.['phrenic'];
    expect(phrenicTemplate).toBeDefined();
    state = setDnD35EntityData(
      state,
      psionId,
      applyCreatureTemplate(getDnD35EntityData(state, psionId), phrenicTemplate!, { sysContent: sys })
    );
    state = syncActorResourcePoolsComponent(state, psionId, getDnD35EntityData(state, psionId), sys);
    state = refreshResourcePools(state, psionId, 'rest_8h');

    // Give Wizard prepared L1 magic_missile
    const wizDnd = getDnD35EntityData(state, wizId);
    state = setDnD35EntityData(state, wizId, {
      ...wizDnd,
      conditions: ['blinded'],
      spellbooksByClass: {
        wizard: {
          ...wizDnd.spellbooksByClass!['wizard']!,
          preparedSlots: [{ spellLevel: 1, slotKind: 'general', preparedSpellId: 'magic_missile', expended: false }]
        }
      }
    });

    // L1 Spellthief (1d6 sneak attack) sacrifices 1d6 -> deals 0d6 sneak damage yet steals magic_missile!
    const atkDag = evaluateDnD35eEntityDAG(state, pid)!;
    const defDag = evaluateDnD35eEntityDAG(state, wizId)!;
    const strikeRes = executeCombatStrikeExchange({
      state,
      attackerId: pid,
      defenderId: wizId,
      strike: atkDag.attackRoutine.strikes[0]!,
      strikeIndex: 0,
      totalStrikes: 1,
      attackerData: atkDag.dndData,
      defenderData: defDag.dndData,
      attackerSelfTags: atkDag.selfTags,
      defenderSelfTags: defDag.selfTags,
      attackerEval: atkDag,
      defenderEval: defDag,
      defenderHpRemaining: 30,
      cleavesUsedThisTurn: 0,
      forcedAttackRoll: 18
    });
    state = strikeRes.state;
    const thDnd = getDnD35EntityData(state, pid);
    expect(thDnd.stolenArcana?.some((e) => e.kind === 'spell' && e.spellOrPowerId === 'magic_missile')).toBe(true);
    expect(getDnD35EntityData(state, wizId).spellbooksByClass?.['wizard']?.preparedSlots?.[0]?.expended).toBe(true);
    expect(evaluateDnD35eEntityDAG(state, pid)!.selfTags).toContain(DND35E_STEAL_ARCANA_TAG.HasStolenSpell);

    // Cast stolen magic_missile directly (consumes stolenArcana entry!)
    const stolenCast = executeDnD35eSpellCast(state, pid, { x: 5, y: 6 }, { spellId: 'magic_missile', classId: 'spellthief' });
    expect(stolenCast.success).toBe(true);
    expect(getDnD35EntityData(stolenCast.state, pid).stolenArcana ?? []).toHaveLength(0);

    // Psithief: steal power & PP from blinded Psion and manifest stolen power
    state = stolenCast.state;
    const psDnd = getDnD35EntityData(state, psionId);
    const samplePowerId = Object.keys(sys.psionicPowers).find((k) => sys.psionicPowers[k]!.level === 1)!;
    state = setDnD35EntityData(state, psionId, {
      ...psDnd,
      conditions: ['blinded'],
      knownPsionicPowersByClass: { psion: [samplePowerId] }
    });
    const atkDag2 = evaluateDnD35eEntityDAG(state, pid)!;
    const psDag = evaluateDnD35eEntityDAG(state, psionId)!;
    const pStrike = executeCombatStrikeExchange({
      state,
      attackerId: pid,
      defenderId: psionId,
      strike: atkDag2.attackRoutine.strikes[0]!,
      strikeIndex: 0,
      totalStrikes: 1,
      attackerData: atkDag2.dndData,
      defenderData: psDag.dndData,
      attackerSelfTags: atkDag2.selfTags,
      defenderSelfTags: psDag.selfTags,
      attackerEval: atkDag2,
      defenderEval: psDag,
      defenderHpRemaining: 30,
      cleavesUsedThisTurn: 0,
      forcedAttackRoll: 18
    });
    state = pStrike.state;
    expect(getDnD35EntityData(state, pid).stolenArcana?.some((e) => e.kind === 'power')).toBe(true);
    const manifestStolen = executePsionicPower(state, pid, { x: 5, y: 6 }, { powerId: samplePowerId });
    expect(manifestStolen.success).toBe(true);
    expect(getDnD35EntityData(manifestStolen.state, pid).stolenArcana ?? []).toHaveLength(0);

    // 1-hour (600 turn) expiry prunes cleanly
    const pruned = pruneExpiredStolenArcana(
      { ...pStrike.state, globalTurn: pStrike.state.globalTurn + 601 },
      pid
    );
    expect(getDnD35EntityData(pruned, pid).stolenArcana ?? []).toHaveLength(0);
  });

  test('Gap 14 (Item Construction & Rituals): Atomic cooperative XP, 0-level min 1 XP scroll, relic, script, tattoo & Blood Bond vengeance', () => {
    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    const [s2, allyId] = createEntity(state);
    state = createLiveActor(s2, pid, {
      classId: 'cleric',
      pos: { x: 5, y: 5 },
      factionId: 'player',
      skillRanks: { knowledge_religion: 5, spellcraft: 5 },
      feats: ['scribe_scroll', 'sanctify_relic', 'scribe_tattoo', 'scribe_martial_script', 'ritual_blood_bonds'],
      knownSpells: ['detect_magic', 'bless'],
      xp: 1200
    });
    state = createLiveActor(state, allyId, {
      classId: 'fighter',
      pos: { x: 5, y: 6 },
      factionId: 'player',
      xp: 1005 // L2 fighter floor is 1000 -> only 5 spare XP!
    });
    state = applyLevelUpToActor(state, pid, { classId: 'cleric', hpMethod: 'average', addedSkillRanks: {}, selectedFeats: [] }).state;
    state = applyLevelUpToActor(state, allyId, { classId: 'fighter', hpMethod: 'average', addedSkillRanks: {}, selectedFeats: [] }).state;
    state = addEntityCurrency(state, pid, 5000 * DND35E_CP_PER_GP).state;
    state = setDnD35EntityData(state, pid, { ...getDnD35EntityData(state, pid), deityId: 'heironeous' });

    // Atomic cooperative XP failure: Contributor B lacks 50 XP -> Contributor A loses 0 XP and 0 GP!
    const failedCoop = executeItemConstruction(state, pid, {
      featId: 'scribe_scroll',
      itemKind: 'scroll',
      customName: 'Scroll of Failure',
      spellOrPowerOrManeuverId: 'bless',
      spellOrPowerLevel: 1,
      casterLevel: 1,
      cooperativeContributors: [
        { entityId: pid, xpShare: 20 },
        { entityId: allyId, xpShare: 50 }
      ]
    });
    expect(failedCoop.success).toBe(false);
    expect((getComponent(failedCoop.state, pid, ComponentType.Fighter) as FighterComponent).xp).toBe(1200);

    // 0-level Scroll enforces 0.5 factor & min 1 XP
    const zeroScroll = executeItemConstruction(state, pid, {
      featId: 'scribe_scroll',
      itemKind: 'scroll',
      customName: 'Scroll of Detect Magic',
      spellOrPowerOrManeuverId: 'detect_magic',
      spellOrPowerLevel: 0,
      casterLevel: 1
    });
    expect(zeroScroll.success).toBe(true);
    expect(zeroScroll.cost?.xpCost).toBe(1);
    expect(zeroScroll.cost?.goldCostGp).toBe(6.25);

    // Sanctified Relic attaches deity link tag
    const relic = executeItemConstruction(zeroScroll.state, pid, {
      featId: 'sanctify_relic',
      itemKind: 'sanctified_relic',
      customName: 'Heironeous Reliquary',
      spellOrPowerLevel: 1,
      casterLevel: 5,
      deityId: 'heironeous'
    });
    expect(relic.success).toBe(true);
    const relicTags = getComponent(relic.state, relic.createdItemEntityId!, ComponentType.Tags) as TagsComponent;
    expect(relicTags.tags).toContain(`${DND35E_RITUAL_TAG.SanctifiedRelicPrefix}heironeous`);

    // Martial Script + Psionic Tattoo (with ally supplying prerequisite)
    const sampleManeuverId = Object.keys(sys.maneuvers)[0]!;
    const samplePowerId = Object.keys(sys.psionicPowers).find((k) => sys.psionicPowers[k]!.level <= 3)!;
    state = setDnD35EntityData(relic.state, allyId, {
      ...getDnD35EntityData(relic.state, allyId),
      knownManeuvers: [sampleManeuverId],
      knownPsionicPowersByClass: { psion: [samplePowerId] }
    });
    const script = executeItemConstruction(state, pid, {
      featId: 'scribe_martial_script',
      itemKind: 'martial_script',
      customName: `Script of ${sampleManeuverId}`,
      spellOrPowerOrManeuverId: sampleManeuverId,
      spellOrPowerLevel: 1,
      casterLevel: 3,
      prerequisiteProviderIds: [allyId]
    });
    expect(script.success).toBe(true);
    const tattoo = executeItemConstruction(script.state, pid, {
      featId: 'scribe_tattoo',
      itemKind: 'psionic_tattoo',
      customName: `Tattoo of ${samplePowerId}`,
      spellOrPowerOrManeuverId: samplePowerId,
      spellOrPowerLevel: 1,
      casterLevel: 3,
      prerequisiteProviderIds: [allyId]
    });
    expect(tattoo.success).toBe(true);

    // Ritual Blood Bonds: 24h duration from getTurnsPerDay, and killing partner B grants Vengeance buff on leader A!
    const ritualRes = executeDnD35eResourcePoolAbility(tattoo.state, pid, 'ritual_blood_bonds', {
      participantIds: [allyId],
      advanceTime: false
    });
    expect(ritualRes.success).toBe(true);
    const expectedTurns = getTurnsPerDay(ritualRes.state);
    const pStatus = getComponent(ritualRes.state, pid, ComponentType.StatusEffects) as StatusEffectsComponent;
    const bondStatus = pStatus.activeEffects.find((e) => e.effectId === 'ritual_blood_bond_active');
    expect(bondStatus?.duration).toBe(expectedTurns);

    const damagedState = addComponent(ritualRes.state, allyId, {
      type: ComponentType.Damage,
      instances: [{ amount: 999, sourceEntityId: pid, tags: ['physical'] }]
    });
    const fatalState = processDnD35eDamage(damagedState);
    const vengeanceStatus = (getComponent(fatalState, pid, ComponentType.StatusEffects) as StatusEffectsComponent).activeEffects.find(
      (e) => e.effectId === DND35E_RITUAL_TAG.BloodBondVengeanceStatusId
    );
    expect(vengeanceStatus).toBeDefined();
  });
});
