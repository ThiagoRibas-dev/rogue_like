import { describe, expect, test } from 'bun:test';
import { dispatchAction } from '../../../src/actions/action.registry.ts';
import { addComponent, createEntity, getComponent, removeEntity } from '../../../src/core/ecs/ecs_core.ts';
import { applyCharacterCreationToPlayer, applyLevelUpToActor, type CharacterCreationDraft } from '../../../src/rulesets/dnd35e/character_builder.ts';
import { computeLevelUpFeatSlots, isFeatAllowedInSlot } from '../../../src/rulesets/dnd35e/builder/builder_feats.ts';
import { buildPostLevelUpPrerequisiteContext } from '../../../src/rulesets/dnd35e/builder/builder_validation.ts';
import { evaluateDnD35eEntityDAG } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { DND35E_PSIONICS_KEY } from '../../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { evaluateOffTurnImmediateReactions, getNextDeclarativeReactionTrigger } from '../../../src/rulesets/dnd35e/combat/immediate_reactions.ts';
import { resolveActorSavingThrow } from '../../../src/rulesets/dnd35e/combat/saving_throw_resolver.ts';
import { syncActorResourcePoolsComponent } from '../../../src/rulesets/dnd35e/level_ledger.ts';
import { executePsionicPower, initiatePsionicAbilityUse } from '../../../src/rulesets/dnd35e/magic/psionics_resolver.ts';
import { resolvePsionicPowerScale } from '../../../src/rulesets/dnd35e/magic/psionics_scaling.ts';
import { resolveEffectiveResistanceAgainstEffect } from '../../../src/rulesets/dnd35e/magic/resistance_resolver.ts';
import { executeDnD35eSpellCast } from '../../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { evaluatePrerequisiteAST } from '../../../src/rulesets/dnd35e/prerequisites.ts';
import { aggregateProgressionChassis } from '../../../src/rulesets/dnd35e/progression.ts';
import { applyCreatureTemplate } from '../../../src/rulesets/dnd35e/templates.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { buildAnatomyEquipmentSlots } from '../../../src/systems/inventory/equipment_slots.ts';
import { runActorTurnStart } from '../../../src/systems/lifecycle.system.ts';
import { ComponentType, type FighterComponent, type ResourcePoolComponent, type StatusEffectsComponent } from '../../../src/types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../../src/types/game-state.types.ts';
import { IntentType } from '../../../src/types/intents/intent.enum.ts';
import { buildGameState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { DnD35eQuickcastOverlay } from '../../../src/rendering/ui/cartridges/dnd35e/DnD35eQuickcastOverlay.tsx';
import { DnD35eSheetAttacksCol } from '../../../src/rendering/ui/cartridges/dnd35e/DnD35eSheetAttacksCol.tsx';
import { DnD35eSheetOverviewCol } from '../../../src/rendering/ui/cartridges/dnd35e/DnD35eSheetOverviewCol.tsx';
import { dnd35eUIDefinition } from '../../../src/rendering/ui/cartridges/dnd35e/dnd35e_ui_registration.tsx';
import { DnD35UIAdapter } from '../../../src/rulesets/dnd35e/ui/dnd35e_ui_adapter.ts';
import { buildDnD35eQuickcastModel } from '../../../src/rulesets/dnd35e/ui/dnd35e_quickcast_model.ts';
import { buildActorHotbarSlots } from '../../../src/rulesets/dnd35e/ui/dnd35e_ui_hotbar.ts';

function setupRealActor(
  state: GameState,
  draft: CharacterCreationDraft,
  isPlayer: boolean,
  x: number,
  y: number,
  factionId = 'player'
): { readonly state: GameState; readonly entityId: EntityId } {
  const existingPlayer = isPlayer
    ? state.entities.find((e) => getComponent(state, e, ComponentType.Player) !== undefined)
    : undefined;
  const cleaned = existingPlayer !== undefined ? removeEntity(state, existingPlayer) : state;
  const [s1, entityId] = createEntity(cleaned);
  let next: GameState = { ...s1, engineMode: EngineMode.TurnBased };
  if (isPlayer) next = addComponent(next, entityId, { type: ComponentType.Player });
  next = addComponent(next, entityId, { type: ComponentType.Actor, speed: 100 });
  next = addComponent(next, entityId, { type: ComponentType.Position, x, y, z: 0 });
  next = addComponent(next, entityId, { type: ComponentType.Faction, factionId });
  next = addComponent(next, entityId, {
    type: ComponentType.Fighter,
    hp: 10,
    maxHp: 10,
    attack: 0,
    defense: 10,
    level: 1,
    xp: 0,
    xpGiven: 0
  });
  next = addComponent(next, entityId, {
    type: ComponentType.Name,
    name: draft.characterName,
    description: 'Phase E3 Psionics test actor'
  });
  next = addComponent(next, entityId, { type: ComponentType.Inventory, items: [], baseCapacity: 30 });
  next = addComponent(next, entityId, {
    type: ComponentType.Equipment,
    slots: buildAnatomyEquipmentSlots('humanoid_biped')
  });
  next = addComponent(next, entityId, { type: ComponentType.StatusEffects, activeEffects: [] });
  next = applyCharacterCreationToPlayer(next, entityId, draft);
  return { state: next, entityId };
}

function levelActorTo(state: GameState, entityId: EntityId, classId: string, targetHd: number): GameState {
  let next = state;
  const sys = getDnD35SystemContent(next.campaign)!;
  const classDef = sys.classes[classId]!;
  for (let hd = 2; hd <= targetHd; hd++) {
    const dnd = getDnD35EntityData(next, entityId);
    const existingLvl = dnd.tracks.find((t) => t.trackId === classId)?.levels ?? 0;
    const nextClsLvl = existingLvl + 1;
    const prevHd = aggregateProgressionChassis(dnd.tracks, 0, dnd.levelAdjustment ?? 0).totalHD;
    const nextTotalHd = prevHd + 1;
    const slots = computeLevelUpFeatSlots(classDef, nextClsLvl, nextTotalHd, dnd.selectedAcfs ?? []);
    const picked: string[] = [];
    for (const slot of slots) {
      const ctx = buildPostLevelUpPrerequisiteContext(
        dnd,
        { classId, hpMethod: 'average', selectedFeats: picked, addedSkillRanks: {} },
        classDef,
        sys,
        picked,
        [],
        []
      );
      const match = Object.values(sys.feats).find((f) => {
        if (f.targetCategory || f.requiresWeaponChoice || f.requiresSkillChoice || f.requiresSpellSchoolChoice) {
          return false;
        }
        if (dnd.feats.includes(f.id) || picked.includes(f.id)) return false;
        if (!isFeatAllowedInSlot(f, slot)) return false;
        return slot.ignorePrerequisites === true || !f.prerequisites || evaluatePrerequisiteAST(f.prerequisites, ctx);
      });
      if (!match) {
        throw new Error(`No eligible feat found for ${classId} L${nextClsLvl} slot ${slot.label}`);
      }
      picked.push(match.id);
    }
    const res = applyLevelUpToActor(next, entityId, {
      classId,
      hpMethod: 'average',
      selectedFeats: picked,
      addedSkillRanks: {},
      ...(nextTotalHd % 4 === 0 ? { abilityScoreIncrease: classId === 'wizard' ? 'int' : 'str' } : {})
    });
    if (!res.success) {
      throw new Error(`Failed leveling to ${hd}: ${res.errorReason ?? 'unknown error'}`);
    }
    next = res.state;
  }
  return next;
}

function applyTemplateToEntity(state: GameState, entityId: EntityId, templateId: string): GameState {
  const sys = getDnD35SystemContent(state.campaign)!;
  const tpl = sys.templates[templateId]!;
  const prevDnd = getDnD35EntityData(state, entityId);
  const updatedDnd = applyCreatureTemplate(prevDnd, tpl, { sysContent: sys });
  const withDnd = setDnD35EntityData(state, entityId, updatedDnd);
  return syncActorResourcePoolsComponent(withDnd, entityId, updatedDnd, sys);
}

describe('Milestone 197.3 (Phase E.3): XPH Psionics, PR<->SR Transparency & Declarative Immediate Reactions', () => {
  const campaign = loadCampaignFromDisk('dnd35e-crypt');

  test('1. Phrenic template hydrates PR = 10 + HD, Naturally Psionic PP, and 1..20 HD PLA unlocks without skipping cap rules', () => {
    const baseState = buildGameState(campaign);
    const created = setupRealActor(
      baseState,
      {
        characterName: 'Phrenic Vanguard',
        raceId: 'human',
        classId: 'fighter',
        alignment: 'LG',
        abilityMethod: 'point_buy',
        pointBuyBudget: 36,
        baseAbilityScores: { str: 14, dex: 12, con: 14, int: 14, wis: 12, cha: 18 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { concentration: 4 },
        selectedFeats: ['power_attack', 'cleave', 'toughness'],
        knownSpells: []
      },
      true,
      5,
      5
    );

    let state = levelActorTo(created.state, created.entityId, 'fighter', 14);
    state = applyTemplateToEntity(state, created.entityId, 'phrenic');

    const dnd = getDnD35EntityData(state, created.entityId);
    const poolComp = getComponent(state, created.entityId, ComponentType.ResourcePool) as ResourcePoolComponent;

    expect(dnd.appliedTemplateIds).toContain('phrenic');
    expect(dnd.subtypes).toContain('psionic');
    expect(dnd.powerResistance).toBe(24);
    expect(poolComp.pools[DND35E_PSIONICS_KEY.PowerPointsPoolId]?.max).toBe(1);

    const unlockedIds = (dnd.psiLikeAbilities ?? []).map((p) => p.powerId);
    expect(unlockedIds).toContain('defensive_precognition');
    expect(unlockedIds).toContain('empty_mind');
    expect(unlockedIds).toContain('intellect_fortress');
    expect(unlockedIds).toContain('psychic_crush');
    expect(unlockedIds).toContain('energy_current');
    expect(unlockedIds).toContain('tower_of_iron_will');
    expect(unlockedIds).not.toContain('psionic_teleport');

    expect(poolComp.pools['pla:empty_mind']?.max).toBe(3);
    expect(poolComp.pools['pla:intellect_fortress']?.max).toBe(3);
    expect(poolComp.pools['pla:tower_of_iron_will']?.max).toBe(1);
  });

  test('2. PR <-> SR Transparency honors rulesetOptions.psionicsMagicTransparency across spells and powers', () => {
    const baseState = buildGameState(campaign);

    const casterRes = setupRealActor(
      baseState,
      {
        characterName: 'Sorcerer Tester',
        raceId: 'human',
        classId: 'sorcerer',
        alignment: 'LN',
        abilityMethod: 'point_buy',
        pointBuyBudget: 36,
        baseAbilityScores: { str: 10, dex: 12, con: 12, int: 12, wis: 10, cha: 18 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { concentration: 4 },
        selectedFeats: ['toughness', 'improved_initiative'],
        knownSpells: ['magic_missile']
      },
      true,
      5,
      5,
      'player'
    );
    let state = levelActorTo(casterRes.state, casterRes.entityId, 'sorcerer', 14);

    const defenderRes = setupRealActor(
      state,
      {
        characterName: 'Phrenic Guard',
        raceId: 'human',
        classId: 'fighter',
        alignment: 'LE',
        abilityMethod: 'point_buy',
        pointBuyBudget: 36,
        baseAbilityScores: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 16 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { climb: 4 },
        selectedFeats: ['toughness', 'iron_will', 'power_attack'],
        knownSpells: []
      },
      false,
      7,
      5,
      'bandits'
    );
    state = levelActorTo(defenderRes.state, defenderRes.entityId, 'fighter', 14);
    state = applyTemplateToEntity(state, defenderRes.entityId, 'phrenic');

    const transparentRes = resolveEffectiveResistanceAgainstEffect(state, defenderRes.entityId, 'magic');
    expect(transparentRes.transparencyActive).toBe(true);
    expect(transparentRes.rawPr).toBe(24);
    expect(transparentRes.effectiveResistance).toBe(24);

    const preHp = (getComponent(state, defenderRes.entityId, ComponentType.Fighter) as FighterComponent).hp;
    const fizzleCast = executeDnD35eSpellCast(
      state,
      casterRes.entityId,
      { x: 7, y: 5, z: 0 },
      { classId: 'sorcerer', spellId: 'magic_missile', forcedSrRoll: 5 }
    );
    expect(fizzleCast.success).toBe(true);
    const postFizzleHp = (
      getComponent(fizzleCast.state, defenderRes.entityId, ComponentType.Fighter) as FighterComponent
    ).hp;
    expect(postFizzleHp).toBe(preHp);

    const nonTransparentState: GameState = {
      ...state,
      campaign: {
        ...state.campaign,
        rules: {
          ...state.campaign.rules,
          rulesetOptions: { psionicsMagicTransparency: false }
        }
      }
    };
    const nonTransMagic = resolveEffectiveResistanceAgainstEffect(
      nonTransparentState,
      defenderRes.entityId,
      'magic'
    );
    const nonTransPsi = resolveEffectiveResistanceAgainstEffect(
      nonTransparentState,
      defenderRes.entityId,
      'psionic'
    );
    expect(nonTransMagic.effectiveResistance).toBe(0);
    expect(nonTransPsi.effectiveResistance).toBe(24);

    const bypassCast = executeDnD35eSpellCast(
      nonTransparentState,
      casterRes.entityId,
      { x: 7, y: 5, z: 0 },
      { classId: 'sorcerer', spellId: 'magic_missile', forcedSrRoll: 2 }
    );
    const postBypassHp = (
      getComponent(bypassCast.state, defenderRes.entityId, ComponentType.Fighter) as FighterComponent
    ).hp;
    expect(postBypassHp).toBeLessThan(preHp);
  });

  test('3. Auto-augmented Phrenic PLAs scale with ML = Total HD and reject manual augmentation above ML', () => {
    const baseState = buildGameState(campaign);
    const heroRes = setupRealActor(
      baseState,
      {
        characterName: 'Myn Phrenic',
        raceId: 'human',
        classId: 'fighter',
        alignment: 'LG',
        abilityMethod: 'point_buy',
        pointBuyBudget: 36,
        baseAbilityScores: { str: 14, dex: 12, con: 14, int: 14, wis: 14, cha: 18 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { concentration: 4 },
        selectedFeats: ['toughness', 'power_attack', 'cleave'],
        knownSpells: []
      },
      true,
      5,
      5,
      'player'
    );
    let state = levelActorTo(heroRes.state, heroRes.entityId, 'fighter', 14);
    state = applyTemplateToEntity(state, heroRes.entityId, 'phrenic');
    state = runActorTurnStart(state, heroRes.entityId);

    const foeRes = setupRealActor(
      state,
      {
        characterName: 'Brute Target',
        raceId: 'human',
        classId: 'fighter',
        alignment: 'CE',
        abilityMethod: 'point_buy',
        pointBuyBudget: 36,
        baseAbilityScores: { str: 16, dex: 10, con: 14, int: 8, wis: 8, cha: 8 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { climb: 4 },
        selectedFeats: ['toughness', 'power_attack', 'cleave'],
        knownSpells: []
      },
      false,
      7,
      5,
      'bandits'
    );
    state = foeRes.state;

    const heroDnd = getDnD35EntityData(state, heroRes.entityId);
    const poolComp = getComponent(state, heroRes.entityId, ComponentType.ResourcePool) as ResourcePoolComponent;
    const curPoolMap = new Map(state.components);
    const entityComps = curPoolMap.get(heroRes.entityId)!;
    curPoolMap.set(heroRes.entityId, {
      ...entityComps,
      [ComponentType.ResourcePool]: {
        ...poolComp,
        pools: {
          ...poolComp.pools,
          [DND35E_PSIONICS_KEY.PowerPointsPoolId]: {
            ...poolComp.pools[DND35E_PSIONICS_KEY.PowerPointsPoolId]!,
            current: 20,
            max: 20
          }
        }
      }
    });
    state = { ...state, components: curPoolMap };

    const sys = getDnD35SystemContent(state.campaign)!;
    const precogDef = sys.psionicPowers!.defensive_precognition!;
    const precogScale = resolvePsionicPowerScale(heroDnd, precogDef, { isPsiLikeAbility: true });
    expect(precogScale.manifesterLevel).toBe(14);
    expect(precogScale.augmentPpSpent).toBe(13);
    expect(precogScale.modifierValueBonus).toBe(4); // 1 base + 4 = +5 insight AC & Saves

    // Over-cap manual augmentation fails before spending PP
    const overCap = initiatePsionicAbilityUse(state, heroRes.entityId, 'psionic:mind_thrust=14');
    expect(overCap.success).toBe(false);

    // Defensive Precognition PLA self-buff (+5 insight AC, +5 insight saves)
    const beforeDag = evaluateDnD35eEntityDAG(state, heroRes.entityId)!;
    const precogUse = dispatchAction(state, {
      type: IntentType.UseAbility,
      entityId: heroRes.entityId,
      effectId: 'pla:defensive_precognition'
    });
    expect(precogUse.success).toBe(true);
    const afterPrecogDag = evaluateDnD35eEntityDAG(precogUse.state, heroRes.entityId)!;
    expect(afterPrecogDag.dagResult.acBreakdown.fullAC).toBe(beforeDag.dagResult.acBreakdown.fullAC + 5);
    expect(afterPrecogDag.dagResult.saves.will).toBe(beforeDag.dagResult.saves.will + 5);

    // Reset turn and cast Force Screen PLA (+7 shield AC at ML 14)
    state = runActorTurnStart(precogUse.state, heroRes.entityId);
    const forceUse = dispatchAction(state, {
      type: IntentType.UseAbility,
      entityId: heroRes.entityId,
      effectId: 'pla:force_screen'
    });
    expect(forceUse.success).toBe(true);
    const afterForceDag = evaluateDnD35eEntityDAG(forceUse.state, heroRes.entityId)!;
    expect(afterForceDag.dagResult.acBreakdown.fullAC).toBe(afterPrecogDag.dagResult.acBreakdown.fullAC + 7);

    // Targeted Mind Thrust PLA -> opens targetingMode, then executes 14d10 damage
    state = runActorTurnStart(forceUse.state, heroRes.entityId);
    const preFoeHp = (getComponent(state, foeRes.entityId, ComponentType.Fighter) as FighterComponent).hp;
    const thrustStart = dispatchAction(state, {
      type: IntentType.UseAbility,
      entityId: heroRes.entityId,
      effectId: 'pla:mind_thrust'
    });
    expect(thrustStart.state.targetingMode?.active).toBe(true);
    expect(thrustStart.state.targetingMode?.context?.verb).toBe(DND35E_PSIONICS_KEY.VerbActivatePla);

    const thrustRes = executePsionicPower(
      thrustStart.state,
      heroRes.entityId,
      { x: 7, y: 5, z: 0 },
      { powerId: 'mind_thrust', isPsiLikeAbility: true, forcedSaveRoll: 1 }
    );
    expect(thrustRes.success).toBe(true);
    const postFoeHp = (getComponent(thrustRes.state, foeRes.entityId, ComponentType.Fighter) as FighterComponent).hp;
    expect(postFoeHp).toBeLessThan(preFoeHp);

    // Psychic Crush failed Will save drops target to -1 HP
    const crushState = runActorTurnStart(state, heroRes.entityId);
    const crushFail = executePsionicPower(
      crushState,
      heroRes.entityId,
      { x: 7, y: 5, z: 0 },
      { powerId: 'psychic_crush', isPsiLikeAbility: true, forcedSaveRoll: 1 }
    );
    const crushedHp = (getComponent(crushFail.state, foeRes.entityId, ComponentType.Fighter) as FighterComponent).hp;
    expect(crushedHp).toBe(-1);
  });

  test('4. Armed Immediate Reactions: Empty Mind (+Will save) & Tower of Iron Will / Intellect Fortress auto-trigger off-turn', () => {
    const baseState = buildGameState(campaign);

    const defenderRes = setupRealActor(
      baseState,
      {
        characterName: 'Psionic Defender',
        raceId: 'human',
        classId: 'fighter',
        alignment: 'LG',
        abilityMethod: 'point_buy',
        pointBuyBudget: 36,
        baseAbilityScores: { str: 14, dex: 12, con: 14, int: 12, wis: 14, cha: 18 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { concentration: 4 },
        selectedFeats: ['toughness', 'power_attack', 'cleave'],
        knownSpells: []
      },
      true,
      5,
      5,
      'player'
    );
    let state = levelActorTo(defenderRes.state, defenderRes.entityId, 'fighter', 14);
    state = applyTemplateToEntity(state, defenderRes.entityId, 'phrenic');
    state = runActorTurnStart(state, defenderRes.entityId);

    const attackerRes = setupRealActor(
      state,
      {
        characterName: 'Psychic Attacker',
        raceId: 'human',
        classId: 'wizard',
        alignment: 'CE',
        abilityMethod: 'point_buy',
        pointBuyBudget: 36,
        baseAbilityScores: { str: 10, dex: 12, con: 12, int: 18, wis: 12, cha: 12 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { concentration: 4 },
        selectedFeats: ['toughness', 'improved_initiative'],
        knownSpells: []
      },
      false,
      7,
      5,
      'bandits'
    );
    state = levelActorTo(attackerRes.state, attackerRes.entityId, 'wizard', 14);
    state = applyTemplateToEntity(state, attackerRes.entityId, 'phrenic');
    const attackerPools = getComponent(state, attackerRes.entityId, ComponentType.ResourcePool) as ResourcePoolComponent;
    const nextCompMap = new Map(state.components);
    nextCompMap.set(attackerRes.entityId, {
      ...nextCompMap.get(attackerRes.entityId)!,
      [ComponentType.ResourcePool]: {
        ...attackerPools,
        pools: {
          ...attackerPools.pools,
          [DND35E_PSIONICS_KEY.PowerPointsPoolId]: {
            ...attackerPools.pools[DND35E_PSIONICS_KEY.PowerPointsPoolId]!,
            current: 20,
            max: 20
          }
        }
      }
    });
    state = { ...state, components: nextCompMap };

    // Arm Empty Mind on Will save
    state = addComponent(state, defenderRes.entityId, {
      type: ComponentType.TacticalDoctrine,
      reactionPolicies: {
        'pla:empty_mind': { trigger: 'on_will_save', enabled: true }
      }
    });

    const beforeEmptyUses = (getComponent(state, defenderRes.entityId, ComponentType.ResourcePool) as ResourcePoolComponent)
      .pools['pla:empty_mind']!.current;
    const saveRes = resolveActorSavingThrow({
      state,
      entityId: defenderRes.entityId,
      saveType: 'will',
      saveModifier: 10,
      dc: 25,
      forcedNaturalRoll: 8
    });
    // Base 10 + 8 (Empty Mind ML 14: +2 + floor(13/2)=6) + roll 8 = 26 >= DC 25!
    expect(saveRes.success).toBe(true);
    expect(saveRes.total).toBe(26);
    const afterEmptyUses = (
      getComponent(saveRes.state, defenderRes.entityId, ComponentType.ResourcePool) as ResourcePoolComponent
    ).pools['pla:empty_mind']!.current;
    expect(afterEmptyUses).toBe(beforeEmptyUses - 1);

    // Repeat Will save while status is still active should NOT double-spend uses, while DAG carries +8 Will mod
    const repeatDag = evaluateDnD35eEntityDAG(saveRes.state, defenderRes.entityId)!;
    const repeatSave = resolveActorSavingThrow({
      state: saveRes.state,
      entityId: defenderRes.entityId,
      saveType: 'will',
      saveModifier: repeatDag.dagResult.saves.will,
      dc: 20,
      forcedNaturalRoll: 10
    });
    expect(
      (getComponent(repeatSave.state, defenderRes.entityId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
        'pla:empty_mind'
      ]!.current
    ).toBe(beforeEmptyUses - 1);

    // Arm Intellect Fortress on incoming spell/psionic damage -> status applied cleanly & charge consumed
    let fortState = runActorTurnStart(state, defenderRes.entityId);
    fortState = addComponent(fortState, defenderRes.entityId, {
      type: ComponentType.TacticalDoctrine,
      reactionPolicies: {
        'pla:intellect_fortress': { trigger: 'on_incoming_psionic_or_spell', enabled: true }
      }
    });
    const fortTrigger = executePsionicPower(
      fortState,
      attackerRes.entityId,
      { x: 5, y: 5, z: 0 },
      { powerId: 'energy_current', isPsiLikeAbility: false, forcedPrRoll: 20, forcedSaveRoll: 1 }
    );
    const defenderStatuses = (
      getComponent(fortTrigger.state, defenderRes.entityId, ComponentType.StatusEffects) as StatusEffectsComponent
    ).activeEffects;
    expect(defenderStatuses.some((e) => e.effectId === 'half_magic_psionic_damage')).toBe(true);
    expect(
      (getComponent(fortTrigger.state, defenderRes.entityId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
        'pla:intellect_fortress'
      ]!.current
    ).toBe(2);
  });

  test('5. Generalized immediate reactions preserve Abrupt Jaunt and Invisible Fist declaratively', () => {
    const baseState = buildGameState(campaign);

    const wizRes = setupRealActor(
      baseState,
      {
        characterName: 'Conjurer Tester',
        raceId: 'human',
        classId: 'wizard',
        alignment: 'LN',
        abilityMethod: 'point_buy',
        pointBuyBudget: 36,
        baseAbilityScores: { str: 8, dex: 14, con: 12, int: 18, wis: 10, cha: 10 },
        selectedAcfs: ['wizard_abrupt_jaunt_1'],
        domains: [],
        specialistSchool: 'conjuration',
        prohibitedSchools: ['evocation', 'necromancy'],
        skillRanks: { concentration: 4 },
        selectedFeats: ['toughness', 'improved_initiative'],
        knownSpells: ['mage_armor']
      },
      true,
      5,
      5,
      'player'
    );
    let state = runActorTurnStart(wizRes.state, wizRes.entityId);
    const jauntStart = dispatchAction(state, {
      type: IntentType.UseAbility,
      entityId: wizRes.entityId,
      effectId: 'pool:abrupt_jaunt'
    });
    expect(jauntStart.success).toBe(true);
    expect(jauntStart.state.targetingMode?.context?.verb).toBe('immediate_evade_teleport');

    const monkRes = setupRealActor(
      baseState,
      {
        characterName: 'Invisible Monk',
        raceId: 'human',
        classId: 'monk',
        alignment: 'LE',
        abilityMethod: 'point_buy',
        pointBuyBudget: 36,
        baseAbilityScores: { str: 14, dex: 16, con: 12, int: 10, wis: 16, cha: 8 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { hide: 4 },
        selectedFeats: ['toughness', 'improved_initiative'],
        knownSpells: []
      },
      true,
      5,
      5,
      'player'
    );
    state = monkRes.state;
    const monkL2 = applyLevelUpToActor(state, monkRes.entityId, {
      classId: 'monk',
      hpMethod: 'average',
      selectedAcfs: ['monk_invisible_fist_2'],
      selectedFeats: ['combat_reflexes'],
      addedSkillRanks: { hide: 1 }
    });
    expect(monkL2.success).toBe(true);
    const monkReady = runActorTurnStart(monkL2.state, monkRes.entityId);
    const monkData = getDnD35EntityData(monkReady, monkRes.entityId);
    expect(monkData.activeClassFeatures).toContain('invisible_fist');

    const foeRes = setupRealActor(
      monkReady,
      {
        characterName: 'Orc Attacker',
        raceId: 'human',
        classId: 'fighter',
        alignment: 'CE',
        abilityMethod: 'point_buy',
        pointBuyBudget: 36,
        baseAbilityScores: { str: 16, dex: 12, con: 14, int: 8, wis: 8, cha: 8 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { climb: 4 },
        selectedFeats: ['toughness', 'power_attack', 'cleave'],
        knownSpells: []
      },
      false,
      6,
      5,
      'bandits'
    );
    const armedState = addComponent(foeRes.state, monkRes.entityId, {
      type: ComponentType.TacticalDoctrine,
      reactionPolicies: {
        invisible_fist: { trigger: 'before_melee_attack', enabled: true }
      }
    });
    const fistUse = dispatchAction(armedState, {
      type: IntentType.UseAbility,
      entityId: monkRes.entityId,
      effectId: 'pool:invisible_fist'
    });
    expect(fistUse.success).toBe(true);
    const monkStatuses = (
      getComponent(fistUse.state, monkRes.entityId, ComponentType.StatusEffects) as StatusEffectsComponent
    ).activeEffects;
    expect(monkStatuses.some((e) => e.effectId === 'invisible_active')).toBe(true);

    const offTurn = evaluateOffTurnImmediateReactions(armedState, 'before_melee_attack', foeRes.entityId, monkRes.entityId);
    expect(offTurn.triggered).toBe(true);
  });
});


function setupPhrenicActorForUi(campaign: ReturnType<typeof loadCampaignFromDisk>): {
  readonly state: GameState;
  readonly playerId: EntityId;
} {
  const base = { ...buildGameState(campaign), engineMode: EngineMode.TurnBased };
  const existing = base.entities.find((e) => getComponent(base, e, ComponentType.Player) !== undefined);
  const cleaned = existing !== undefined ? removeEntity(base, existing) : base;
  const [s1, playerId] = createEntity(cleaned);
  let state = addComponent(s1, playerId, { type: ComponentType.Player });
  state = addComponent(state, playerId, { type: ComponentType.Actor, speed: 100 });
  state = addComponent(state, playerId, { type: ComponentType.Position, x: 5, y: 5, z: 0 });
  state = addComponent(state, playerId, { type: ComponentType.Faction, factionId: 'player' });
  state = addComponent(state, playerId, {
    type: ComponentType.Fighter,
    hp: 20,
    maxHp: 20,
    attack: 0,
    defense: 10,
    level: 1,
    xp: 0,
    xpGiven: 0
  });
  state = addComponent(state, playerId, { type: ComponentType.Inventory, items: [], baseCapacity: 30 });
  state = addComponent(state, playerId, {
    type: ComponentType.Equipment,
    slots: buildAnatomyEquipmentSlots('humanoid_biped')
  });

  const draft: CharacterCreationDraft = {
    characterName: 'Phrenic UI Hero',
    raceId: 'human',
    classId: 'fighter',
    alignment: 'LG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 36,
    baseAbilityScores: { str: 14, dex: 12, con: 14, int: 14, wis: 14, cha: 18 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { concentration: 4 },
    selectedFeats: ['power_attack', 'cleave', 'toughness'],
    knownSpells: []
  };
  state = applyCharacterCreationToPlayer(state, playerId, draft);
  const sys = getDnD35SystemContent(state.campaign)!;
  const classDef = sys.classes.fighter!;

  for (let hd = 2; hd <= 14; hd++) {
    const dnd = getDnD35EntityData(state, playerId);
    const nextClsLvl = (dnd.tracks.find((t) => t.trackId === 'fighter')?.levels ?? 0) + 1;
    const prevHd = aggregateProgressionChassis(dnd.tracks, 0, dnd.levelAdjustment ?? 0).totalHD;
    const nextTotalHd = prevHd + 1;
    const slots = computeLevelUpFeatSlots(classDef, nextClsLvl, nextTotalHd, dnd.selectedAcfs ?? []);
    const picked: string[] = [];
    for (const slot of slots) {
      const ctx = buildPostLevelUpPrerequisiteContext(
        dnd,
        { classId: 'fighter', hpMethod: 'average', selectedFeats: picked, addedSkillRanks: {} },
        classDef,
        sys,
        picked,
        [],
        []
      );
      const match = Object.values(sys.feats).find((f) => {
        if (f.targetCategory || f.requiresWeaponChoice || f.requiresSkillChoice || f.requiresSpellSchoolChoice) {
          return false;
        }
        if (dnd.feats.includes(f.id) || picked.includes(f.id)) return false;
        if (!isFeatAllowedInSlot(f, slot)) return false;
        return slot.ignorePrerequisites === true || !f.prerequisites || evaluatePrerequisiteAST(f.prerequisites, ctx);
      });
      if (!match) throw new Error(`No eligible feat at HD ${hd}`);
      picked.push(match.id);
    }
    const res = applyLevelUpToActor(state, playerId, {
      classId: 'fighter',
      hpMethod: 'average',
      selectedFeats: picked,
      addedSkillRanks: {},
      ...(nextTotalHd % 4 === 0 ? { abilityScoreIncrease: 'cha' } : {})
    });
    if (!res.success) throw new Error(res.errorReason ?? 'level-up failed');
    state = res.state;
  }

  let updatedDnd = applyCreatureTemplate(getDnD35EntityData(state, playerId), sys.templates.phrenic!, { sysContent: sys });
  // Also grant two known psionic powers to exercise Quickcast Augmentation PP steppers cleanly
  updatedDnd = {
    ...updatedDnd,
    knownPsionicPowersByClass: { psion: ['mind_thrust', 'energy_current'] }
  };
  state = setDnD35EntityData(state, playerId, updatedDnd);
  state = syncActorResourcePoolsComponent(state, playerId, updatedDnd, sys);

  const poolsComp = getComponent(state, playerId, ComponentType.ResourcePool) as ResourcePoolComponent;
  const comps = new Map(state.components);
  comps.set(playerId, {
    ...comps.get(playerId)!,
    [ComponentType.ResourcePool]: {
      ...poolsComp,
      pools: {
        ...poolsComp.pools,
        power_points: { ...poolsComp.pools.power_points!, current: 18, max: 18 }
      }
    }
  });
  state = runActorTurnStart({ ...state, components: comps }, playerId);
  return { state, playerId };
}

describe('Milestone 197.4 (Phase E.4): Full Psionics UI (Quickcast Accordions, Augmentation Steppers, Sheet & Hotbar)', () => {
  const campaign = loadCampaignFromDisk('dnd35e-crypt');

  test('1. Quickcast model & Preact overlay render Psionics/PLA accordions, PP balance, DCs, and live Augmentation steppers', () => {
    const { state, playerId } = setupPhrenicActorForUi(campaign);

    // Pure fighter/phrenic with PLAs unlocks Quickcast dock command even without Vancian spells
    const quickcastCmd = dnd35eUIDefinition.dockCommands?.find((c) => c.id === 'dnd35e_quickcast');
    expect(quickcastCmd?.isAvailable?.(state, playerId)).toBe(true);

    const model = buildDnD35eQuickcastModel(state, playerId, {
      activeModifierIds: [],
      collapsedClassIds: [],
      augmentPpByPowerId: { mind_thrust: 5 }
    });
    expect(model.psionics).toBeDefined();
    expect(model.psionics?.powerPointsCurrent).toBe(18);
    expect(model.psionics?.manifesterLevel).toBe(14);
    expect(model.psionics?.plaTiles.length).toBeGreaterThanOrEqual(12);

    const emptyMindTile = model.psionics?.plaTiles.find((t) => t.powerId === 'empty_mind');
    expect(emptyMindTile?.effectId).toBe('pla:empty_mind');
    expect(emptyMindTile?.remainingUses).toBe(3);

    const augThrust = model.psionics?.manifestedTiles.find((t) => t.powerId === 'mind_thrust');
    expect(augThrust?.effectId).toBe('psionic:mind_thrust=5');
    expect(augThrust?.augmentPp).toBe(5);
    expect(augThrust?.maxAugmentPp).toBe(13);

    const html = renderToString(h(DnD35eQuickcastOverlay, { state }));
    expect(html).toContain('PSIONICS &amp; PSI-LIKE ABILITIES');
    expect(html).toContain('PP 18/18');
    expect(html).toContain('ML 14');
    expect(html).toContain('Mind Thrust');
    expect(html).toContain('Empty Mind');
    expect(html).toContain('+0 Aug');
  });

  test('2. Sheet Overview/Attacks columns & Hotbar render PR, Transparency badge, PLAs, and Immediate Reaction toggles', () => {
    const { state, playerId } = setupPhrenicActorForUi(campaign);
    const armedState = addComponent(state, playerId, {
      type: ComponentType.TacticalDoctrine,
      reactionPolicies: {
        'pla:empty_mind': { trigger: 'on_will_save', enabled: true },
        'pla:intellect_fortress': { trigger: 'on_incoming_psionic_or_spell', enabled: true }
      }
    });

    const adapter = new DnD35UIAdapter();
    const evalResult = evaluateDnD35eEntityDAG(armedState, playerId);
    const sheetModel = adapter.getCharacterSheetData({ state: armedState, entityId: playerId, evalResult });

    const overviewHtml = renderToString(
      h(DnD35eSheetOverviewCol, { state: armedState, playerId, evalResult, sheetModel })
    );
    expect(overviewHtml).toContain('PR');
    expect(overviewHtml).toContain('24');

    const attacksHtml = renderToString(
      h(DnD35eSheetAttacksCol, { state: armedState, playerId, evalResult, sheetModel })
    );
    expect(attacksHtml).toContain('Psionics &amp; Psi-Like Abilities');
    expect(attacksHtml).toContain('PR 24 (SR ↔ PR Transparency)');
    expect(attacksHtml).toContain('React: Will Save');
    expect(attacksHtml).toContain('React: Incoming Spell/Psi');

    // Declarative cycling helper cycles cleanly between declared triggers and off
    expect(getNextDeclarativeReactionTrigger('off', ['on_will_save'])).toBe('on_will_save');
    expect(getNextDeclarativeReactionTrigger('on_will_save', ['on_will_save'])).toBe('off');

    // Hotbar exposes PLAs directly and excludes raw power_points fuel pool
    const bank1 = adapter.getHotbarData({ state: armedState, entityId: playerId }, 1).slots;
    const bank2 = adapter.getHotbarData({ state: armedState, entityId: playerId }, 2).slots;
    const hotbar = [...bank1, ...bank2];
    expect(hotbar.some((s) => s.actionPayload?.id === 'power_points')).toBe(false);
    expect(hotbar.some((s) => s.actionPayload?.id === 'pla:defensive_precognition')).toBe(true);
  });
});
