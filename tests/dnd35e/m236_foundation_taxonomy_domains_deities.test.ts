import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { processDnD35eDamage } from '../../src/rulesets/dnd35e/cartridge/dnd35e_damage_processor.ts';
import { executeCombatStrikeExchange } from '../../src/rulesets/dnd35e/combat/combat_exchange_pipeline.ts';
import { resolveEffectiveDamageReduction } from '../../src/rulesets/dnd35e/combat/damage_vitality.ts';
import { executeDnD35eResourcePoolAbility } from '../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import {
  DND35E_IMMUNITY_KEY,
  DND35E_RULE_KEY,
  DND35E_TRAIT_TAG
} from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { resolveActorMagicItemActivation } from '../../src/rulesets/dnd35e/equipment/magic_item_activation.ts';
import { syncActorResourcePoolsComponent } from '../../src/rulesets/dnd35e/level_ledger.ts';
import { executeDnD35eSpellCast, resolveDnD35eSpellItemEffect } from '../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { collectActorSpellLikeAbilities } from '../../src/rulesets/dnd35e/magic/sla_scaling.ts';
import { prepareSpellIntoSlot } from '../../src/rulesets/dnd35e/magic/spellbook_actions.ts';
import { resolveTypedModifiers } from '../../src/rulesets/dnd35e/modifiers/stacking_engine.ts';
import { resolveEffectiveDomainLevel } from '../../src/rulesets/dnd35e/progression.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import {
  AUTO_SUCCEED_STEALTH_TOTAL,
  evaluateStealthDetection,
  toggleActorStealth
} from '../../src/rulesets/dnd35e/spatial/stealth_resolver.ts';
import { applyCreatureTemplate } from '../../src/rulesets/dnd35e/templates.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { prayAtAltarOrShrine } from '../../src/systems/religion.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { buildClericDraft, createLiveDnD35eActor, levelUpActorTo } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function spawnAltar(
  state: GameState,
  deityId: string,
  x: number,
  y: number
): { readonly state: GameState; readonly altarId: EntityId } {
  let [s1, altarId] = createEntity(state);
  s1 = addComponent(s1, altarId, { type: ComponentType.Position, x, y, z: 0 });
  s1 = addComponent(s1, altarId, { type: ComponentType.Name, name: `Altar of ${deityId}`, description: 'Sacred shrine' });
  s1 = addComponent(s1, altarId, {
    type: ComponentType.Interactable,
    typeKey: 'altar',
    name: `Altar of ${deityId}`,
    icon: '⛩️',
    tags: ['altar', 'shrine', `deity:${deityId}`],
    triggerIds: []
  });
  return { state: s1, altarId };
}

function applyTemplateOnActor(state: GameState, actorId: EntityId, templateId: string): GameState {
  const sys = getDnD35SystemContent(state.campaign)!;
  const tpl = sys.templates[templateId]!;
  expect(tpl).toBeDefined();
  const nextDnd = applyCreatureTemplate(getDnD35EntityData(state, actorId), tpl, {
    sysContent: sys,
    enforcePrerequisites: false
  });
  let nextState = setDnD35EntityData(state, actorId, nextDnd);
  nextState = syncActorResourcePoolsComponent(nextState, actorId, getDnD35EntityData(nextState, actorId), sys);
  return nextState;
}

describe('Milestone 236 — Foundation Taxonomy, Domains, Deities & Ruleset Tables', () => {
  test('1. Creature Type Immunities & Traits: Canonical tokens across Undead, Construct, Ooze, Plant, and Elemental', () => {
    initRNG(23601);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;

    for (const typeId of ['undead', 'construct', 'ooze', 'plant', 'elemental'] as const) {
      const def = sys.creatureTypes[typeId]!;
      expect(def).toBeDefined();
      expect(def.immunities).toContain(DND35E_IMMUNITY_KEY.Stunning);
      expect(def.immunities).not.toContain('stun');
    }

    for (const typeId of ['undead', 'construct'] as const) {
      const def = sys.creatureTypes[typeId]!;
      expect(def.immunities).toContain(DND35E_IMMUNITY_KEY.Nonlethal);
      expect(def.immunities).not.toContain('nonlethal_damage');
      expect(def.immunities).toContain(DND35E_IMMUNITY_KEY.Fatigue);
      expect(def.immunities).toContain(DND35E_IMMUNITY_KEY.Exhaustion);
    }

    const ooze = sys.creatureTypes['ooze']!;
    expect(ooze.traitBundles[0]?.grantedTags).toContain(DND35E_TRAIT_TAG.Sightless);
    expect(ooze.immunities).toContain(DND35E_IMMUNITY_KEY.MindAffecting);
    expect(ooze.immunities).toContain(DND35E_IMMUNITY_KEY.Polymorph);
    expect(ooze.immunities).toContain(DND35E_IMMUNITY_KEY.GazeAttacks);
    expect(ooze.immunities).toContain(DND35E_IMMUNITY_KEY.VisualIllusions);
    expect(sys.creatureTypes['plant']?.immunities).toContain(DND35E_IMMUNITY_KEY.Polymorph);

    // Live Undead (ghost-templated actor) resists stunning spell effects and nonlethal damage
    const { state: baseState } = buildOpenArenaState(campaign, { playerX: 5, playerY: 5, playerHp: 40 });
    const caster = createLiveDnD35eActor(baseState, {
      characterName: 'Enchanter',
      raceId: 'human',
      classId: 'wizard',
      alignment: 'N',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 10, dex: 12, con: 12, int: 18, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { concentration: 4 },
      selectedFeats: ['spell_focus_evocation', 'toughness'],
      knownSpells: ['sound_burst'],
      equipmentMode: 'custom',
      customEquipmentItems: []
    }, { isPlayer: true, x: 5, y: 5 });

    const foe = createLiveDnD35eActor(caster.state, buildClericDraft('SpecterVictim', 'nerull', 'NE'), {
      isPlayer: false,
      factionId: 'monsters',
      x: 6,
      y: 5
    });
    let state = applyTemplateOnActor(foe.state, foe.entityId, 'ghost');

    // Nonlethal damage is mitigated completely by undead 'nonlethal' immunity
    const foeFighterBefore = getComponent(state, foe.entityId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, foe.entityId, {
      type: ComponentType.Damage,
      instances: [{ amount: 15, sourceEntityId: caster.entityId, tags: ['nonlethal'] }]
    });
    state = processDnD35eDamage(state);
    const foeFighterAfter = getComponent(state, foe.entityId, ComponentType.Fighter) as FighterComponent;
    expect(foeFighterAfter.hp).toBe(foeFighterBefore.hp);
    expect(getDnD35EntityData(state, foe.entityId).nonlethalDamage).toBe(0);

    // Ooze actor DAG projects trait:sightless, mind_affecting, and polymorph immunities
    const oozeActor = createLiveDnD35eActor(state, buildClericDraft('GelatinousTest', 'nerull', 'N'), {
      isPlayer: false,
      factionId: 'monsters',
      x: 7,
      y: 5
    });
    state = setDnD35EntityData(oozeActor.state, oozeActor.entityId, {
      ...getDnD35EntityData(oozeActor.state, oozeActor.entityId),
      creatureType: 'ooze'
    });
    const oozeDag = evaluateDnD35eEntityDAG(state, oozeActor.entityId)!;
    expect(oozeDag.selfTags).toContain(DND35E_TRAIT_TAG.Sightless);
    expect(oozeDag.dndData.immunities).toContain(DND35E_IMMUNITY_KEY.MindAffecting);
    expect(oozeDag.dndData.immunities).toContain(DND35E_IMMUNITY_KEY.Polymorph);

    // Sound Burst against stunned-immune undead never leaves target stunned
    const wizWithSb = prepareSpellIntoSlot(
      setDnD35EntityData(state, caster.entityId, {
        ...getDnD35EntityData(state, caster.entityId),
        knownSpells: ['sound_burst'],
        spellbooksByClass: {
          ...getDnD35EntityData(state, caster.entityId).spellbooksByClass,
          wizard: {
            ...getDnD35EntityData(state, caster.entityId).spellbooksByClass!['wizard']!,
            knownSpellIds: ['magic_missile', 'sound_burst']
          }
        }
      }),
      caster.entityId,
      'wizard',
      'sound_burst',
      1
    );
    const castSb = executeDnD35eSpellCast(wizWithSb, caster.entityId, { x: 6, y: 5 }, {
      classId: 'wizard',
      spellId: 'sound_burst',
      bypassSlotSpend: true,
      targetEntityId: foe.entityId
    });
    const foeStatuses = getComponent(castSb.state, foe.entityId, ComponentType.StatusEffects) as
      | StatusEffectsComponent
      | undefined;
    expect(foeStatuses?.activeEffects.some((e) => e.effectId === 'stunned') ?? false).toBe(false);
  });

  test('2. Incorporeal Auto-Succeed Move Silently & Subtype Tags / Alignment DR Bypass', () => {
    initRNG(23602);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;

    // Native & Psionic subtypes load cleanly; Aquatic carries canonical trait:water_breathing
    expect(sys.subtypes['native']?.grantedTags).toContain('subtype:native');
    expect(sys.subtypes['psionic']?.grantedTags).toContain('subtype:psionic');
    expect(sys.subtypes['psionic']?.grantedTags).toContain('trait:naturally_psionic');
    expect(sys.subtypes['aquatic']?.grantedTags).toContain('trait:water_breathing');
    expect(sys.subtypes['incorporeal']?.immunities).not.toContain('nonmagical_attacks');

    // Alignment subtypes project weapon_bypass:<align> onto DAG & attack routine
    const arena = buildOpenArenaState(campaign, { playerX: 5, playerY: 5, playerHp: 40 });
    const archon = createLiveDnD35eActor(arena.state, buildClericDraft('Archon', 'heironeous', 'LG'), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    let state = setDnD35EntityData(archon.state, archon.entityId, {
      ...getDnD35EntityData(archon.state, archon.entityId),
      subtypes: ['good', 'lawful']
    });
    const archonDag = evaluateDnD35eEntityDAG(state, archon.entityId)!;
    expect(archonDag.selfTags).toContain('weapon_bypass:good');
    expect(archonDag.selfTags).toContain('weapon_bypass:lawful');
    expect(archonDag.attackRoutine.strikes[0]?.bypassTags).toContain('good');
    expect(archonDag.attackRoutine.strikes[0]?.bypassTags).toContain('lawful');

    // Ghost-templated Incorporeal stalker auto-succeeds Move Silently vs high-Listen observer behind opaque wall
    const wallTileId = Object.values(campaign.tiles).find((t) => !t.transparent)?.id ?? 'stone_wall';
    state = {
      ...state,
      map: {
        ...state.map,
        tiles: state.map.tiles.map((t) => (t.x === 6 && t.y === 5 ? { ...t, tileId: wallTileId } : t))
      }
    };
    const observer = createLiveDnD35eActor(state, {
      characterName: 'SharpEars',
      raceId: 'human',
      classId: 'rogue',
      alignment: 'N',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 10, dex: 14, con: 12, int: 12, wis: 18, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { listen: 4, spot: 4 },
      selectedFeats: ['alertness', 'toughness'],
      knownSpells: [],
      equipmentMode: 'custom',
      customEquipmentItems: []
    }, { isPlayer: false, factionId: 'monsters', x: 7, y: 5 });
    state = levelUpActorTo(observer.state, observer.entityId, 'rogue', 6, { skillPointTarget: 'listen' });

    const ghostCreated = createLiveDnD35eActor(state, buildClericDraft('Wisp', 'nerull', 'NE'), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    state = applyTemplateOnActor(ghostCreated.state, ghostCreated.entityId, 'ghost');
    const stealthEntered = toggleActorStealth(state, ghostCreated.entityId);
    expect(stealthEntered.isStealthed).toBe(true);
    state = stealthEntered.state;
    const doctrine = getComponent(state, ghostCreated.entityId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent;
    expect(doctrine.stealth?.lastMoveSilentlyRoll).toBe(AUTO_SUCCEED_STEALTH_TOTAL);

    const det = evaluateStealthDetection(state, ghostCreated.entityId, 'new_observer_los', {
      forcedHideD20: 20,
      forcedObserverListenD20: { [observer.entityId]: 20 },
      forcedObserverSpotD20: { [observer.entityId]: 1 }
    });
    expect(det.broken).toBe(false);
  });

  test('3. Pure SRD Lich, Half-Celestial, and Half-Fiend Templates via Live Progression & Combat', () => {
    initRNG(23603);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;
    const arena = buildOpenArenaState(campaign, { playerX: 5, playerY: 5, playerHp: 60 });

    // A. Pure SRD Lich on L11 Wizard
    const wiz0 = createLiveDnD35eActor(arena.state, {
      characterName: 'Malakor',
      raceId: 'human',
      classId: 'wizard',
      alignment: 'NE',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 10, dex: 12, con: 14, int: 18, wis: 12, cha: 14 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { concentration: 4, knowledge_arcana: 4, spellcraft: 4 },
      selectedFeats: ['craft_wondrous_item', 'toughness'],
      knownSpells: ['magic_missile'],
      equipmentMode: 'custom',
      customEquipmentItems: []
    }, { isPlayer: true, x: 5, y: 5 });
    let state = levelUpActorTo(wiz0.state, wiz0.entityId, 'wizard', 11);
    const lichSkillIds = ['hide', 'listen', 'move_silently', 'search', 'sense_motive', 'spot'] as const;
    const preLichDag = evaluateDnD35eEntityDAG(state, wiz0.entityId)!;
    const preLichSkills = Object.fromEntries(
      lichSkillIds.map((id) => [id, preLichDag.resolvedSkills[id]!.totalModifier])
    );

    state = applyTemplateOnActor(state, wiz0.entityId, 'lich');
    const lichDag = evaluateDnD35eEntityDAG(state, wiz0.entityId)!;
    expect(lichDag.dndData.tracks.every((t) => t.hitDieSides === 12)).toBe(true);
    expect(sys.templates['lich']?.crAdjustment).toBe(2);
    const lichFromCr11 = applyCreatureTemplate(
      { ...getDnD35EntityData(wiz0.state, wiz0.entityId), cr: 11 },
      sys.templates['lich']!,
      { sysContent: sys, enforcePrerequisites: false }
    );
    expect(lichFromCr11.cr).toBe(13);
    expect(lichDag.dndData.spellResistance ?? 0).toBe(0);
    expect(lichDag.dndData.subtypes).toContain('augmented');
    expect(lichDag.dndData.immunities).toContain(DND35E_IMMUNITY_KEY.Polymorph);
    expect(lichDag.selfTags).toContain('natural_limb_magic:all');
    expect(resolveEffectiveDamageReduction(lichDag.dndData)).toEqual({
      amount: 15,
      bypassTags: ['bludgeoning', 'magic'],
      requireAllTags: true
    });
    expect(
      resolveTypedModifiers(
        lichDag.statModifiers.filter((m) => m.targetStat === 'turn_resistance'),
        { selfTags: lichDag.selfTags }
      )
    ).toBe(4);
    for (const skillId of lichSkillIds) {
      expect(lichDag.resolvedSkills[skillId]!.totalModifier).toBeGreaterThanOrEqual(preLichSkills[skillId]! + 8);
    }
    expect(sys.templates['zombie']?.grantedTags).toContain('trait:single_actions_only');
    expect(sys.templates['wyrm_of_war']?.grantedTags).toEqual([]);

    // B. Half-Celestial at 12 HD: DR 10/magic, 9 SLAs up to 11 HD, Smite Evil (+0 atk, +12 dmg)
    const cel0 = createLiveDnD35eActor(state, {
      characterName: 'Uriel',
      raceId: 'human',
      classId: 'fighter',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 14 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: ['power_attack', 'cleave', 'toughness'],
      knownSpells: [],
      equipmentMode: 'custom',
      customEquipmentItems: []
    }, { isPlayer: true, x: 5, y: 5 });
    state = levelUpActorTo(cel0.state, cel0.entityId, 'fighter', 12);
    state = applyTemplateOnActor(state, cel0.entityId, 'half_celestial');

    const celDag = evaluateDnD35eEntityDAG(state, cel0.entityId)!;
    expect(resolveEffectiveDamageReduction(celDag.dndData)).toEqual({ amount: 10, bypassTags: ['magic'] });
    const celSlas = collectActorSpellLikeAbilities(celDag.dndData, sys).map((s) => s.spellId);
    expect(celSlas).toContain('protection_from_evil');
    expect(celSlas).toContain('holy_smite');
    expect(celSlas).toContain('holy_word');
    expect(celSlas).not.toContain('holy_aura');

    // Arm Half-Celestial Smite Evil & strike Evil foe -> +12 dmg, +0 fixedAttackBonus
    const evilFoe = createLiveDnD35eActor(state, buildClericDraft('Baal', 'nerull', 'NE'), {
      isPlayer: false,
      factionId: 'monsters',
      x: 6,
      y: 5
    });
    state = evilFoe.state;
    const armEvil = executeDnD35eResourcePoolAbility(state, cel0.entityId, 'half_celestial_smite_evil');
    expect(armEvil.success).toBe(true);
    state = armEvil.state;

    const celAtkEval = evaluateDnD35eEntityDAG(state, cel0.entityId)!;
    const evilDefEval = evaluateDnD35eEntityDAG(state, evilFoe.entityId)!;
    const evilStrike = executeCombatStrikeExchange({
      state,
      attackerId: cel0.entityId,
      defenderId: evilFoe.entityId,
      strike: celAtkEval.attackRoutine.strikes[0]!,
      strikeIndex: 0,
      totalStrikes: 1,
      defenderHpRemaining: 40,
      cleavesUsedThisTurn: 0,
      attackerData: celAtkEval.dndData,
      defenderData: evilDefEval.dndData,
      attackerSelfTags: celAtkEval.selfTags,
      defenderSelfTags: evilDefEval.selfTags,
      attackerEval: celAtkEval,
      defenderEval: evilDefEval,
      forcedAttackRoll: 19,
      forcedConfirmRoll: 1
    });
    expect(evilStrike.hit).toBe(true);
    const evilHitLog = evilStrike.state.messages.map((m) => m.text).join('\n');
    expect(evilHitLog).toContain(`+ ${celAtkEval.attackRoutine.strikes[0]!.attackBonus} =`);
    expect(evilHitLog).toContain('[Smite +12]');
    expect(getComponent(evilStrike.state, evilFoe.entityId, ComponentType.Damage)?.instances[0]?.amount ?? 0).toBeGreaterThanOrEqual(15);

    // C. Half-Fiend at 12 HD: DR 10/magic, 5 SLAs up to 11 HD, Smite Good (+0 atk, +12 dmg)
    const fiend0 = createLiveDnD35eActor(evilStrike.state, {
      characterName: 'Malphas',
      raceId: 'human',
      classId: 'fighter',
      alignment: 'CE',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 14 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: ['power_attack', 'cleave', 'toughness'],
      knownSpells: [],
      equipmentMode: 'custom',
      customEquipmentItems: []
    }, { isPlayer: true, x: 5, y: 5 });
    state = levelUpActorTo(fiend0.state, fiend0.entityId, 'fighter', 12);
    state = applyTemplateOnActor(state, fiend0.entityId, 'half_fiend');

    const fiendDag = evaluateDnD35eEntityDAG(state, fiend0.entityId)!;
    expect(resolveEffectiveDamageReduction(fiendDag.dndData)).toEqual({ amount: 10, bypassTags: ['magic'] });
    const fiendSlas = collectActorSpellLikeAbilities(fiendDag.dndData, sys).map((s) => s.spellId);
    expect(fiendSlas).toContain('darkness');
    expect(fiendSlas).toContain('contagion');
    expect(fiendSlas).toContain('blasphemy');
    expect(fiendSlas).not.toContain('horrid_wilting');

    const goodFoe = createLiveDnD35eActor(state, buildClericDraft('Gabriel', 'pelor', 'LG'), {
      isPlayer: false,
      factionId: 'monsters',
      x: 6,
      y: 5
    });
    state = goodFoe.state;
    const armGood = executeDnD35eResourcePoolAbility(state, fiend0.entityId, 'half_fiend_smite_good');
    expect(armGood.success).toBe(true);
    state = armGood.state;
    const fiendAtkEval = evaluateDnD35eEntityDAG(state, fiend0.entityId)!;
    const goodDefEval = evaluateDnD35eEntityDAG(state, goodFoe.entityId)!;
    const goodStrike = executeCombatStrikeExchange({
      state,
      attackerId: fiend0.entityId,
      defenderId: goodFoe.entityId,
      strike: fiendAtkEval.attackRoutine.strikes[0]!,
      strikeIndex: 0,
      totalStrikes: 1,
      defenderHpRemaining: 40,
      cleavesUsedThisTurn: 0,
      attackerData: fiendAtkEval.dndData,
      defenderData: goodDefEval.dndData,
      attackerSelfTags: fiendAtkEval.selfTags,
      defenderSelfTags: goodDefEval.selfTags,
      attackerEval: fiendAtkEval,
      defenderEval: goodDefEval,
      forcedAttackRoll: 19,
      forcedConfirmRoll: 1
    });
    expect(goodStrike.hit).toBe(true);
    const goodHitLog = goodStrike.state.messages.map((m) => m.text).join('\n');
    expect(goodHitLog).toContain(`+ ${fiendAtkEval.attackRoutine.strikes[0]!.attackBonus} =`);
    expect(goodHitLog).toContain('[Smite +12]');
    expect(getComponent(goodStrike.state, goodFoe.entityId, ComponentType.Damage)?.instances[0]?.amount ?? 0).toBeGreaterThanOrEqual(15);
  });

  test('4. All 6 Wired Domain Granted Powers (Death, Destruction, Strength, Travel, Animal, Magic)', () => {
    initRNG(23604);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const arena = buildOpenArenaState(campaign, { playerX: 5, playerY: 5, playerHp: 40 });

    // Cleric A (L4 Nerull: Death + Destruction)
    const clericA = createLiveDnD35eActor(arena.state, {
      ...buildClericDraft('Morgrim', 'nerull', 'NE'),
      domains: ['death', 'destruction']
    }, { isPlayer: true, x: 5, y: 5 });
    let state = levelUpActorTo(clericA.state, clericA.entityId, 'cleric', 4);

    // Living target with 3 HP (4d6 min 4 >= 3 -> guaranteed Death Touch slay)
    const livingVictim = createLiveDnD35eActor(state, buildClericDraft('WoundedFoe', 'pelor', 'NG'), {
      isPlayer: false,
      factionId: 'monsters',
      x: 6,
      y: 5
    });
    state = addComponent(livingVictim.state, livingVictim.entityId, {
      ...(getComponent(livingVictim.state, livingVictim.entityId, ComponentType.Fighter) as FighterComponent),
      hp: 3,
      maxHp: 30
    });
    // Undead target immune to death effects
    const undeadVictim = createLiveDnD35eActor(state, buildClericDraft('SkeletonFoe', 'nerull', 'NE'), {
      isPlayer: false,
      factionId: 'monsters',
      x: 5,
      y: 6
    });
    state = applyTemplateOnActor(undeadVictim.state, undeadVictim.entityId, 'lich');
    state = addComponent(state, undeadVictim.entityId, {
      ...(getComponent(state, undeadVictim.entityId, ComponentType.Fighter) as FighterComponent),
      hp: 3,
      maxHp: 30
    });

    // Out-of-range Death Touch pre-flight fails WITHOUT consuming charge or standard action
    const distantVictim = createLiveDnD35eActor(state, buildClericDraft('FarFoe', 'pelor', 'NG'), {
      isPlayer: false,
      factionId: 'monsters',
      x: 12,
      y: 5
    });
    const outOfRangeRes = executeDnD35eResourcePoolAbility(
      distantVictim.state,
      clericA.entityId,
      'domain_death_touch',
      { targetEntityId: distantVictim.entityId }
    );
    expect(outOfRangeRes.success).toBe(false);
    expect(
      (getComponent(outOfRangeRes.state, clericA.entityId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
        'domain_death_touch'
      ]?.current
    ).toBe(1);

    // Death Touch slays wounded living target on hit
    const deathRes = executeDnD35eResourcePoolAbility(outOfRangeRes.state, clericA.entityId, 'domain_death_touch', {
      targetEntityId: livingVictim.entityId,
      forcedAttackerRoll: 20
    });
    expect(deathRes.success).toBe(true);
    state = deathRes.state;
    expect((getComponent(state, livingVictim.entityId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThanOrEqual(-10);

    // Reset pool to verify death_effects immunity on Lich victim
    const resetPools = getComponent(state, clericA.entityId, ComponentType.ResourcePool) as ResourcePoolComponent;
    state = addComponent(state, clericA.entityId, {
      ...resetPools,
      pools: { ...resetPools.pools, domain_death_touch: { ...resetPools.pools['domain_death_touch']!, current: 1 } }
    });
    state = setDnD35EntityData(state, clericA.entityId, {
      ...getDnD35EntityData(state, clericA.entityId),
      actionBudget: createRoundActionBudget({ dexModifier: 1, hasCombatReflexes: false })
    });
    const immuneRes = executeDnD35eResourcePoolAbility(state, clericA.entityId, 'domain_death_touch', {
      targetEntityId: undeadVictim.entityId,
      forcedAttackerRoll: 20
    });
    expect(immuneRes.success).toBe(true);
    expect((getComponent(immuneRes.state, undeadVictim.entityId, ComponentType.Fighter) as FighterComponent).hp).toBe(3);
    state = immuneRes.state;

    // Destruction Smite arms free action and grants fixed +4 attack & +4 damage (cleric L4)
    const destRes = executeDnD35eResourcePoolAbility(state, clericA.entityId, 'domain_destruction_smite');
    expect(destRes.success).toBe(true);
    state = destRes.state;
    const destAtkEval = evaluateDnD35eEntityDAG(state, clericA.entityId)!;
    const destDefEval = evaluateDnD35eEntityDAG(state, undeadVictim.entityId)!;
    expect(destAtkEval.selfTags).toContain('status:domain_destruction_smite_armed');
    const destExch = executeCombatStrikeExchange({
      state,
      attackerId: clericA.entityId,
      defenderId: undeadVictim.entityId,
      strike: destAtkEval.attackRoutine.strikes[0]!,
      strikeIndex: 0,
      totalStrikes: 1,
      defenderHpRemaining: 30,
      cleavesUsedThisTurn: 0,
      attackerData: destAtkEval.dndData,
      defenderData: destDefEval.dndData,
      attackerSelfTags: destAtkEval.selfTags,
      defenderSelfTags: destDefEval.selfTags,
      attackerEval: destAtkEval,
      defenderEval: destDefEval,
      forcedAttackRoll: 15,
      forcedConfirmRoll: 1
    });
    expect(destExch.hit).toBe(true);
    const expectedAtkWithSmite = destAtkEval.attackRoutine.strikes[0]!.attackBonus + 4;
    const hitLogText = destExch.state.messages.map((m) => m.text).join('\n');
    expect(hitLogText).toContain(`+ ${expectedAtkWithSmite} =`);
    expect(hitLogText).toContain('[Smite +4]');

    // Cleric B (L4 Fharlanghn: Strength + Travel)
    const clericB = createLiveDnD35eActor(arena.state, {
      ...buildClericDraft('Vagabond', 'fharlanghn', 'NG'),
      domains: ['strength', 'travel']
    }, { isPlayer: true, x: 5, y: 5 });
    let stateB = levelUpActorTo(clericB.state, clericB.entityId, 'cleric', 4);
    const strBefore = evaluateDnD35eEntityDAG(stateB, clericB.entityId)!.dagResult.effectiveAbilities.str.base!;

    const strRes = executeDnD35eResourcePoolAbility(stateB, clericB.entityId, 'domain_feat_of_strength');
    expect(strRes.success).toBe(true);
    stateB = strRes.state;
    const strAfter = evaluateDnD35eEntityDAG(stateB, clericB.entityId)!.dagResult.effectiveAbilities.str.base!;
    expect(strAfter).toBe(strBefore + 4);

    // Travel Freedom of Movement: pool scales to 4/4 at Cleric L4, activates trait & ruleOverride
    const poolsB = getComponent(stateB, clericB.entityId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(poolsB.pools['domain_freedom_of_movement']?.max).toBe(4);
    const travelRes = executeDnD35eResourcePoolAbility(stateB, clericB.entityId, 'domain_freedom_of_movement');
    expect(travelRes.success).toBe(true);
    stateB = travelRes.state;
    const dagB = evaluateDnD35eEntityDAG(stateB, clericB.entityId)!;
    expect(dagB.selfTags).toContain('trait:freedom_of_movement');
    expect(
      dagB.ruleOverrides.some((r) => r.ruleKey === DND35E_RULE_KEY.AutoEscapeGrappleAndPins && r.value === true)
    ).toBe(true);

    // Cleric C (L4 Boccob: Animal + Magic)
    const clericC = createLiveDnD35eActor(arena.state, {
      ...buildClericDraft('Sage', 'boccob', 'N'),
      domains: ['animal', 'magic']
    }, { isPlayer: true, x: 5, y: 5 });
    let stateC = levelUpActorTo(clericC.state, clericC.entityId, 'cleric', 4);

    const animalRes = executeDnD35eResourcePoolAbility(stateC, clericC.entityId, 'domain_speak_with_animals');
    expect(animalRes.success).toBe(true);
    stateC = animalRes.state;
    expect(
      (getComponent(stateC, clericC.entityId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
        'domain_speak_with_animals'
      ]?.current
    ).toBe(0);
    const animalCastLog = stateC.messages.map((m) => m.text).join('\n');
    expect(animalCastLog).toContain('Speak with Animals');

    // Magic Domain: L4 Cleric uses Wizard spell-trigger/completion items (fireball) at effective CL 2 = floor(4/2)
    const magicAct = resolveActorMagicItemActivation(stateC, clericC.entityId, 'fireball', 'spell_trigger');
    expect(magicAct.activated).toBe(true);
    expect(magicAct.userHasSpellOnList).toBe(true);
    expect(magicAct.effectiveCasterLevel).toBe(2);

    // Control: Cleric without Magic domain must roll UMD and fails on nat-1 forced UMD roll
    const nonMagicAct = resolveActorMagicItemActivation(stateB, clericB.entityId, 'fireball', 'spell_trigger', {
      forcedUmdRoll: 1
    });
    expect(nonMagicAct.userHasSpellOnList).toBe(false);
    expect(nonMagicAct.activated).toBe(false);

    // Live spell-item pipeline (`resolveDnD35eSpellItemEffect`) enforces Magic domain activation when gated
    const gatedTarget = createLiveDnD35eActor(stateC, buildClericDraft('ItemTarget', 'nerull', 'NE'), {
      isPlayer: false,
      factionId: 'monsters',
      x: 7,
      y: 5
    });
    const magicWandCast = resolveDnD35eSpellItemEffect(
      gatedTarget.state,
      clericC.entityId,
      'spell:fireball',
      'Wand of Fireball',
      gatedTarget.entityId,
      { activationType: 'spell_trigger', forcedUmdRoll: 1 }
    );
    expect(magicWandCast).not.toBeNull();
    expect(magicWandCast!.messages.map((m) => m.text).join('\n')).not.toContain('fails to activate');

    const blockedWandCast = resolveDnD35eSpellItemEffect(
      stateB,
      clericB.entityId,
      'spell:fireball',
      'Wand of Fireball',
      clericB.entityId,
      { activationType: 'spell_trigger', forcedUmdRoll: 1 }
    );
    expect(blockedWandCast).not.toBeNull();
    expect(blockedWandCast!.messages.map((m) => m.text).join('\n')).toContain('fails to activate');
  });

  test('5. All 37 Deities Prayer Intervention Parity & Live Bahamut/Orcus Prayer Resolution', () => {
    initRNG(23605);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;

    const allDeities = Object.values(sys.deities);
    expect(allDeities.length).toBe(37);
    for (const deity of allDeities) {
      expect(deity.prayerInterventions).toBeDefined();
      expect(deity.prayerInterventions?.cooldownTurns).toBe(100);
      expect(deity.prayerInterventions?.favoredAid.length).toBeGreaterThan(0);
      expect(deity.prayerInterventions?.chosenAid.length).toBeGreaterThan(0);
      expect(deity.prayerInterventions?.anathemaRebuke.length).toBeGreaterThan(0);
    }

    // Live Bahamut favored aid & Orcus anathema rebuke via prayAtAltarOrShrine
    const { state: s0, playerId } = buildOpenArenaState(campaign, { playerX: 5, playerY: 5, playerHp: 30 });
    const bahamutDevotee = createLiveDnD35eActor(s0, buildClericDraft('PlatCleric', 'bahamut', 'LG'), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    let state = { ...bahamutDevotee.state, globalTurn: 1000 };
    const { state: sWithAltars, altarId: bahamutAltar } = spawnAltar(state, 'bahamut', 6, 5);
    const { state: sWithTiamat, altarId: tiamatAltar } = spawnAltar(sWithAltars, 'tiamat', 5, 6);
    const { state: sWithAll, altarId: orcusAltar } = spawnAltar(sWithTiamat, 'orcus', 4, 5);
    state = sWithAll;

    const fighter = getComponent(state, bahamutDevotee.entityId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, bahamutDevotee.entityId, { ...fighter, hp: 5, maxHp: 30 });
    state = addComponent(state, bahamutDevotee.entityId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'bahamut',
      favorScore: 40,
      taboosViolated: [],
      penanceDebt: 0
    });

    const bahamutPray = prayAtAltarOrShrine(state, bahamutDevotee.entityId, bahamutAltar);
    expect(bahamutPray.intervened).toBe(true);
    expect(
      (getComponent(bahamutPray.state, bahamutDevotee.entityId, ComponentType.Fighter) as FighterComponent).hp
    ).toBeGreaterThan(5);
    expect(
      (
        getComponent(bahamutPray.state, bahamutDevotee.entityId, ComponentType.StatusEffects) as StatusEffectsComponent
      ).activeEffects.some((e) => e.effectId === 'divine_blessing')
    ).toBe(true);

    // Rival Tiamat altar rebukes the Bahamut devotee
    const tiamatRebuke = prayAtAltarOrShrine(
      { ...bahamutPray.state, globalTurn: 1200 },
      bahamutDevotee.entityId,
      tiamatAltar
    );
    expect(
      (
        getComponent(tiamatRebuke.state, bahamutDevotee.entityId, ComponentType.StatusEffects) as StatusEffectsComponent
      ).activeEffects.some((e) => e.effectId === 'divine_wrath')
    ).toBe(true);

    // Rival Orcus altar rebukes a Pelor devotee
    const pelorDevotee = createLiveDnD35eActor(tiamatRebuke.state, buildClericDraft('SunCleric', 'pelor', 'NG'), {
      isPlayer: false,
      factionId: 'players',
      x: 4,
      y: 6
    });
    const orcusRebuke = prayAtAltarOrShrine(
      { ...pelorDevotee.state, globalTurn: 1400 },
      pelorDevotee.entityId,
      orcusAltar
    );
    expect(
      (
        getComponent(orcusRebuke.state, pelorDevotee.entityId, ComponentType.StatusEffects) as StatusEffectsComponent
      ).activeEffects.some((e) => e.effectId === 'divine_wrath')
    ).toBe(true);
    expect(playerId).toBeDefined();
  });

  test('6. Cross-Class, Character-Level/HD & Epic Domain Scaling SPOC + Template Bundle Tag Isolation', () => {
    initRNG(23606);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;
    const arena = buildOpenArenaState(campaign, { playerX: 5, playerY: 5, playerHp: 80 });

    // A. Non-Cleric domain-granting class / feat-granted domain falls back to total HD (character level),
    //    and domain_level_uses_character_level RuleOverride promotes multiclass Cleric/Fighter to full HD!
    const multi = createLiveDnD35eActor(arena.state, {
      ...buildClericDraft('PlanarChamp', 'fharlanghn', 'NG'),
      domains: ['strength', 'travel']
    }, { isPlayer: true, x: 5, y: 5 });
    let state = levelUpActorTo(multi.state, multi.entityId, 'cleric', 3);
    state = levelUpActorTo(state, multi.entityId, 'fighter', 5); // Cleric 3 / Fighter 4 = 7 total HD
    const multiDnd = getDnD35EntityData(state, multi.entityId);
    expect(resolveEffectiveDomainLevel(multiDnd, sys, { domainId: 'strength' })).toBe(3);
    expect(
      resolveEffectiveDomainLevel(multiDnd, sys, {
        domainId: 'strength',
        ruleOverrides: [
          { id: 'test_char_lvl', ruleKey: DND35E_RULE_KEY.DomainLevelUsesCharacterLevel, value: true, priority: 10 }
        ]
      })
    ).toBe(7);

    // Non-cleric class (Fighter 5) granted a domain via feat/item scales with total HD (5)
    const featDomainFighter = createLiveDnD35eActor(state, {
      characterName: 'TouchstoneKnight',
      raceId: 'human',
      classId: 'fighter',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: ['power_attack', 'cleave', 'toughness'],
      knownSpells: [],
      equipmentMode: 'custom',
      customEquipmentItems: []
    }, { isPlayer: false, factionId: 'players', x: 6, y: 5 });
    state = levelUpActorTo(featDomainFighter.state, featDomainFighter.entityId, 'fighter', 5);
    state = setDnD35EntityData(state, featDomainFighter.entityId, {
      ...getDnD35EntityData(state, featDomainFighter.entityId),
      domains: ['strength', 'magic'],
      domainGrantSources: { strength: 'feat:planar_touchstone', magic: 'feat:planar_touchstone' }
    });
    state = syncActorResourcePoolsComponent(
      state,
      featDomainFighter.entityId,
      getDnD35EntityData(state, featDomainFighter.entityId),
      sys
    );
    const strBefore = evaluateDnD35eEntityDAG(state, featDomainFighter.entityId)!.dagResult.effectiveAbilities.str.base!;
    const featStrRes = executeDnD35eResourcePoolAbility(state, featDomainFighter.entityId, 'domain_feat_of_strength');
    expect(featStrRes.success).toBe(true);
    const strAfter = evaluateDnD35eEntityDAG(featStrRes.state, featDomainFighter.entityId)!.dagResult.effectiveAbilities
      .str.base!;
    expect(strAfter).toBe(strBefore + 5);
    const featMagicAct = resolveActorMagicItemActivation(
      featStrRes.state,
      featDomainFighter.entityId,
      'fireball',
      'spell_trigger'
    );
    expect(featMagicAct.activated).toBe(true);
    expect(featMagicAct.effectiveCasterLevel).toBe(2); // floor(5 / 2)

    // B. Epic L22 (Cleric 20 / Fighter 2 with character_level grant) Strength domain scales cleanly to +22 STR (no L20 cliff!)
    const epicCleric = createLiveDnD35eActor(arena.state, {
      ...buildClericDraft('EpicTitan', 'kord', 'CG'),
      domains: ['strength', 'luck']
    }, { isPlayer: true, x: 5, y: 5 });
    let epicState = levelUpActorTo(epicCleric.state, epicCleric.entityId, 'cleric', 20);
    epicState = levelUpActorTo(epicState, epicCleric.entityId, 'fighter', 3); // +2 Fighter -> 22 total HD
    epicState = setDnD35EntityData(epicState, epicCleric.entityId, {
      ...getDnD35EntityData(epicState, epicCleric.entityId),
      domainGrantSources: { strength: 'character_level' }
    });
    const epicStrBefore = evaluateDnD35eEntityDAG(epicState, epicCleric.entityId)!.dagResult.effectiveAbilities.str
      .base!;
    const epicFeatRes = executeDnD35eResourcePoolAbility(epicState, epicCleric.entityId, 'domain_feat_of_strength');
    expect(epicFeatRes.success).toBe(true);
    const epicStrAfter = evaluateDnD35eEntityDAG(epicFeatRes.state, epicCleric.entityId)!.dagResult.effectiveAbilities
      .str.base!;
    expect(epicStrAfter).toBe(epicStrBefore + 22);

    // C. Template specialQualityBundles[].grantedTags project onto selfTags WITHOUT polluting dndData.subtypes
    const customTemplate = {
      ...sys.templates['lich']!,
      templateId: 'test_bundle_tag_tpl',
      specialQualityBundles: [
        {
          ...sys.templates['lich']!.specialQualityBundles![0]!,
          bundleId: 'test_sq_tag_bundle',
          grantedTags: ['trait:test_bundle_marker']
        }
      ]
    };
    const nextDnd = applyCreatureTemplate(getDnD35EntityData(state, multi.entityId), customTemplate, {
      sysContent: sys,
      enforcePrerequisites: false
    });
    expect(nextDnd.subtypes ?? []).not.toContain('trait:test_bundle_marker');
    const stateWithCustomTpl: GameState = {
      ...setDnD35EntityData(state, multi.entityId, nextDnd),
      campaign: {
        ...state.campaign,
        systemContent: {
          ...sys,
          templates: {
            ...sys.templates,
            test_bundle_tag_tpl: customTemplate
          }
        }
      }
    };
    const customDag = evaluateDnD35eEntityDAG(stateWithCustomTpl, multi.entityId)!;
    expect(customDag.selfTags).toContain('trait:test_bundle_marker');
    expect(customDag.selfTags).not.toContain('subtype:trait:test_bundle_marker');
  });
});
