import { describe, expect, test } from 'bun:test';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { addComponent, createEntity, getComponent, removeEntity } from '../../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../../src/core/ecs/ecs_item_promoter.ts';
import { DnD35eSharedFeatsStep } from '../../../src/rendering/ui/cartridges/dnd35e/DnD35eSharedFeatsStep.tsx';
import { DnD35eSheetOverviewCol } from '../../../src/rendering/ui/cartridges/dnd35e/DnD35eSheetOverviewCol.tsx';
import { DnD35eSheetProgressionTab } from '../../../src/rendering/ui/cartridges/dnd35e/DnD35eSheetProgressionTab.tsx';
import { evaluateDnD35eEntityDAG } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import {
  applyCharacterCreationToPlayer,
  applyLevelUpToActor,
  type CharacterCreationDraft
} from '../../../src/rulesets/dnd35e/character_builder.ts';
import {
  buildOwnedFeatAcquisitionLevelMap,
  computeLevelUpFeatSlots
} from '../../../src/rulesets/dnd35e/builder/builder_feats.ts';
import { buildCreationDraftPrerequisiteContext } from '../../../src/rulesets/dnd35e/builder/builder_validation.ts';
import { executeCombatStrikeExchange } from '../../../src/rulesets/dnd35e/combat/combat_exchange_pipeline.ts';
import { resolveEffectiveDamageReduction } from '../../../src/rulesets/dnd35e/combat/damage_vitality.ts';
import {
  atoneActorInvariantTrack,
  evaluateActorAlignmentInvariants,
  evaluatePeaceAndMenaceAuras,
  resolveActorSaveDcBonusFromModifiers,
  resolveEffectiveEnergyResistance,
  syncActorInvariantTracksFromEntityData
} from '../../../src/rulesets/dnd35e/combat/invariant_enforcement.ts';
import { resolveDnD35eAfflictionStage } from '../../../src/rulesets/dnd35e/afflictions/affliction_progression.ts';
import { executeDnD35eResourcePoolAbility } from '../../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import {
  processPendingSaveRetryOnTurnStart,
  resolveActorSavingThrow
} from '../../../src/rulesets/dnd35e/combat/saving_throw_resolver.ts';
import { syncActorResourcePoolsComponent } from '../../../src/rulesets/dnd35e/level_ledger.ts';
import { resolveTypedModifiersWithBreakdown } from '../../../src/rulesets/dnd35e/modifiers/stacking_engine.ts';
import { projectSpellEffectTags } from '../../../src/rulesets/dnd35e/magic/spell_effects.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { applyCreatureTemplate } from '../../../src/rulesets/dnd35e/templates.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { DnD35UIAdapter } from '../../../src/rulesets/dnd35e/ui/dnd35e_ui_adapter.ts';
import {
  buildAnatomyEquipmentSlots,
  processEquipItemIntent
} from '../../../src/systems/inventory/equipment_slots.ts';
import {
  getActorInvariantTracks,
  isInvariantTrackActive,
  markInvariantTrackViolated
} from '../../../src/systems/invariant_track.system.ts';
import { runActorTurnStart } from '../../../src/systems/lifecycle.system.ts';
import { applyStatusEffect } from '../../../src/systems/status-effect.system.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type InventoryComponent
} from '../../../src/types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../../src/types/game-state.types.ts';
import { buildGameState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';

function createBaseTurnBasedActor(
  stateIn: GameState,
  opts: {
    readonly name: string;
    readonly isPlayer?: boolean;
    readonly factionId?: string;
    readonly x?: number;
    readonly y?: number;
  }
): { readonly state: GameState; readonly entityId: EntityId } {
  let state = { ...stateIn, engineMode: EngineMode.TurnBased };
  if (opts.isPlayer) {
    const existing = state.entities.find((e) => getComponent(state, e, ComponentType.Player) !== undefined);
    if (existing !== undefined) state = removeEntity(state, existing);
  }
  const [s1, entityId] = createEntity(state);
  state = s1;
  if (opts.isPlayer) {
    state = addComponent(state, entityId, { type: ComponentType.Player });
  }
  state = addComponent(state, entityId, { type: ComponentType.Actor, speed: 100 });
  state = addComponent(state, entityId, {
    type: ComponentType.Identity,
    name: opts.name,
    mannerisms: []
  });
  state = addComponent(state, entityId, {
    type: ComponentType.Position,
    x: opts.x ?? 5,
    y: opts.y ?? 5,
    z: 0
  });
  state = addComponent(state, entityId, {
    type: ComponentType.Faction,
    factionId: opts.factionId ?? 'player'
  });
  if (opts.factionId === 'monsters') {
    state = addComponent(state, entityId, { type: ComponentType.Attitude, attitude: 'hostile' });
  }
  state = addComponent(state, entityId, {
    type: ComponentType.Fighter,
    hp: 40,
    maxHp: 40,
    attack: 2,
    defense: 10,
    level: 1,
    xp: 0,
    xpGiven: 0
  });
  state = addComponent(state, entityId, {
    type: ComponentType.Inventory,
    items: [],
    baseCapacity: 30
  });
  state = addComponent(state, entityId, {
    type: ComponentType.Equipment,
    slots: buildAnatomyEquipmentSlots('humanoid_biped')
  });
  return { state, entityId };
}

describe('Phase E.5 — InvariantTrackComponent, BoED Vows, Sanctified Creature & Exalted Mechanics', () => {
  const cachedCampaign = loadCampaignFromDisk('dnd35e-crypt');

  test('Non-retroactive Vow of Poverty taken at HD 3 grants scaled benefits L1-14 and breaks/restores with Ex-Righteous Cohort', () => {
    const campaign = cachedCampaign;
    const sys = getDnD35SystemContent(campaign)!;
    const { state: baseState, entityId: heroId } = createBaseTurnBasedActor(buildGameState(campaign), {
      name: 'Vowed Ascetic',
      isPlayer: true
    });

    const draft: CharacterCreationDraft = {
      characterName: 'Vowed Ascetic',
      raceId: 'human',
      classId: 'monk',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 14, dex: 12, con: 14, int: 12, wis: 18, cha: 14 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { concentration: 4, diplomacy: 4, sense_motive: 4, listen: 4, spot: 4 },
      selectedFeats: ['sacred_vow', 'toughness'],
      knownSpells: [],
      equipmentMode: 'custom',
      customEquipmentItems: []
    };
    let state = applyCharacterCreationToPlayer(baseState, heroId, draft);

    // HD 2: VoP not yet owned -> zero general/exalted periodic slots
    let dnd = getDnD35EntityData(state, heroId);
    const slotsAtHd2 = computeLevelUpFeatSlots(sys.classes.monk, 2, 2, dnd.selectedAcfs ?? [], 0, {
      featRegistry: sys.feats,
      ownedFeatAcquisitionLevels: buildOwnedFeatAcquisitionLevelMap(dnd),
      currentSelectedFeats: []
    });
    expect(slotsAtHd2.some((s) => s.allowedFeatCategories?.includes('exalted'))).toBe(false);

    const lvl2 = applyLevelUpToActor(state, heroId, {
      classId: 'monk',
      hpMethod: 'fixed',
      addedSkillRanks: { concentration: 1, diplomacy: 1, listen: 1, spot: 1 },
      selectedFeats: []
    });
    expect(lvl2.success).toBe(true);
    state = lvl2.state;

    // HD 3: Acquire Vow of Poverty -> non-retroactive grant yields exactly 1 General + 1 Acquisition Exalted slot (NOT HD 2 retroactively)
    dnd = getDnD35EntityData(state, heroId);
    const slotsAtHd3 = computeLevelUpFeatSlots(sys.classes.monk, 3, 3, dnd.selectedAcfs ?? [], 0, {
      featRegistry: sys.feats,
      ownedFeatAcquisitionLevels: buildOwnedFeatAcquisitionLevelMap(dnd),
      currentSelectedFeats: ['vow_of_poverty']
    });
    expect(slotsAtHd3.length).toBe(2);
    expect(slotsAtHd3[1]?.allowedFeatCategories).toEqual(['exalted']);

    const lvl3 = applyLevelUpToActor(state, heroId, {
      classId: 'monk',
      hpMethod: 'fixed',
      addedSkillRanks: { concentration: 1, diplomacy: 1, listen: 1, spot: 1 },
      selectedFeats: ['vow_of_poverty', 'nimbus_of_light']
    });
    expect(lvl3.success).toBe(true);
    state = lvl3.state;

    // HD 4..14: Even HDs (4, 6, 8, 10, 12, 14) unlock Bonus Exalted slots automatically
    const exaltedChoicesByHd: Record<number, string> = {
      4: 'touch_of_golden_ice',
      6: 'lliiras_blessing',
      8: 'vow_of_nonviolence',
      10: 'vow_of_peace',
      12: 'sanctify_natural_attack',
      14: 'stigmata'
    };
    const generalFeatsByHd: Record<number, string> = {
      6: 'dodge',
      9: 'power_attack',
      12: 'blind_fight'
    };

    for (let hd = 4; hd <= 14; hd++) {
      const picks: string[] = [];
      if (generalFeatsByHd[hd]) picks.push(generalFeatsByHd[hd]!);
      if (exaltedChoicesByHd[hd]) picks.push(exaltedChoicesByHd[hd]!);
      const res = applyLevelUpToActor(state, heroId, {
        classId: 'monk',
        hpMethod: 'fixed',
        addedSkillRanks: { concentration: 1, diplomacy: 1, listen: 1, spot: 1 },
        ...(hd % 4 === 0 ? { abilityScoreIncrease: 'wis' } : {}),
        selectedFeats: picks
      });
      expect(res.success).toBe(true);
      state = res.state;
    }

    // Attach a righteous Cohort carrying an exalted feat to verify Ex-Righteous Cohort cascade
    const { state: sWithCohort, entityId: cohortId } = createBaseTurnBasedActor(state, {
      name: 'Exalted Cohort',
      factionId: 'player',
      x: 6,
      y: 5
    });
    state = applyCharacterCreationToPlayer(sWithCohort, cohortId, {
      ...draft,
      characterName: 'Exalted Cohort',
      selectedFeats: ['sacred_vow', 'nimbus_of_light']
    });
    const heroBeforeCohort = getDnD35EntityData(state, heroId);
    state = setDnD35EntityData(state, heroId, {
      ...heroBeforeCohort,
      companions: [
        {
          id: 'faithful_cohort',
          raceId: 'human',
          name: 'Exalted Cohort',
          tags: ['cohort'],
          entityId: cohortId
        }
      ]
    });

    // Verify VoP HD 14 + VoPeace stacking: Exalted AC = 8 + 2 = 10, DR 5/magic, Energy Resistance 5
    const evalActive = evaluateDnD35eEntityDAG(state, heroId)!;
    const acModifiers = resolveTypedModifiersWithBreakdown(evalActive.statModifiers, 'ac', {
      selfTags: evalActive.selfTags
    }).activeModifiers;
    const exaltedAcSum = acModifiers
      .filter((m) => m.bonusType === 'exalted')
      .reduce((sum, m) => sum + m.value, 0);
    expect(exaltedAcSum).toBe(10);
    expect(resolveEffectiveDamageReduction(evalActive.dndData)?.amount).toBe(5);
    expect(resolveEffectiveEnergyResistance(evalActive.dndData).fire).toBe(5);
    expect(evalActive.selfTags).toContain('trait:freedom_of_movement');
    expect(evalActive.selfTags).toContain('weapon_bypass:good');
    expect(evalActive.dagResult.effectiveAbilities.wis.base).toBeGreaterThanOrEqual(24);
    expect(isInvariantTrackActive(state, heroId, 'vow_of_poverty')).toBe(true);

    // Equip a magic weapon (+1 longsword) -> automatic onActorGearChanged violates VoP & suspends Cohort exalted feats
    let magicSwordId: EntityId;
    [state, magicSwordId] = spawnItem(state, 'longsword_plus1', 0, 0);
    const inv = getComponent(state, heroId, ComponentType.Inventory) as InventoryComponent;
    const equipIdx = inv.items.length;
    state = addComponent(state, heroId, { ...inv, items: [...inv.items, magicSwordId] });
    const equipRes = processEquipItemIntent(state, heroId, equipIdx);
    expect(equipRes.success).toBe(true);
    state = equipRes.state;

    expect(isInvariantTrackActive(state, heroId, 'vow_of_poverty')).toBe(false);
    const evalViolated = evaluateDnD35eEntityDAG(state, heroId)!;
    const violatedExaltedSum = resolveTypedModifiersWithBreakdown(evalViolated.statModifiers, 'ac', {
      selfTags: evalViolated.selfTags
    })
      .activeModifiers.filter((m) => m.bonusType === 'exalted')
      .reduce((sum, m) => sum + m.value, 0);
    // VoPeace +2 still stands since no living creature was slain, while VoP +8 vanished!
    expect(violatedExaltedSum).toBe(2);
    expect(resolveEffectiveDamageReduction(evalViolated.dndData)).toBeUndefined();
    expect(resolveEffectiveEnergyResistance(evalViolated.dndData).fire ?? 0).toBe(0);
    expect(getDnD35EntityData(state, cohortId).suppressedBundleIds).toContain('ex_righteous_cohort');

    // Atonement fails while offending gear remains in inventory, then succeeds once removed
    const blockedAtone = atoneActorInvariantTrack(state, heroId, 'vow_of_poverty');
    expect(blockedAtone.atoned).toBe(false);

    const equipAfter = getComponent(state, heroId, ComponentType.Equipment) as EquipmentComponent;
    state = addComponent(state, heroId, {
      ...equipAfter,
      slots: equipAfter.slots.map((s) => (s.equippedItem === magicSwordId ? { ...s, equippedItem: null } : s))
    });
    const invAfter = getComponent(state, heroId, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(state, heroId, {
      ...invAfter,
      items: invAfter.items.filter((id) => id !== magicSwordId)
    });

    // Also give the cohort an independent violated track (vow_of_nonviolence) to ensure master atonement doesn't clear cohort's own breach
    const cohortDndPre = getDnD35EntityData(state, cohortId);
    state = setDnD35EntityData(state, cohortId, {
      ...cohortDndPre,
      feats: [...cohortDndPre.feats, 'vow_of_nonviolence']
    });
    state = syncActorInvariantTracksFromEntityData(state, cohortId);
    state = markInvariantTrackViolated(state, cohortId, 'vow_of_nonviolence', 'Cohort own breach').state;

    const cleanAtone = atoneActorInvariantTrack(state, heroId, 'vow_of_poverty');
    expect(cleanAtone.atoned).toBe(true);
    state = cleanAtone.state;
    expect(isInvariantTrackActive(state, heroId, 'vow_of_poverty')).toBe(true);
    const cohortSuppressedPost = getDnD35EntityData(state, cohortId).suppressedBundleIds ?? [];
    expect(cohortSuppressedPost).not.toContain('ex_righteous_cohort');
    expect(cohortSuppressedPost).not.toContain('nimbus_of_light');
    expect(cohortSuppressedPost).toContain('vow_of_nonviolence');
  });

  test('Sanctified Creature template, Aura of Menace, Light Ray, Touch of Golden Ice, Shatter Weapons, VoN +4 DC, Lliira & Stigmata', () => {
    const campaign = cachedCampaign;
    const sys = getDnD35SystemContent(campaign)!;

    // 1. Setup Sanctified Exalted Hero
    const { state: s0, entityId: heroId } = createBaseTurnBasedActor(buildGameState(campaign), {
      name: 'Sanctified Champion',
      isPlayer: true,
      x: 5,
      y: 5
    });
    let state = applyCharacterCreationToPlayer(s0, heroId, {
      characterName: 'Sanctified Champion',
      raceId: 'human',
      classId: 'monk',
      alignment: 'CE', // intentionally CE initially so we test Sanctified CE -> CG alignment flip!
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 14, dex: 14, con: 14, int: 12, wis: 16, cha: 18 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { concentration: 4, diplomacy: 4, escape_artist: 4, listen: 4, spot: 4 },
      selectedFeats: ['sacred_vow', 'touch_of_golden_ice'],
      knownSpells: [],
      equipmentMode: 'custom',
      customEquipmentItems: []
    });

    // Apply Sanctified Creature onto a fiendish CE base with DR/good
    const baseData = {
      ...getDnD35EntityData(state, heroId),
      subtypes: ['evil'],
      appliedTemplateIds: ['fiendish'],
      damageReduction: { amount: 5, bypassTags: ['good'] }
    };
    const sanctifiedData = applyCreatureTemplate(baseData, sys.templates.sanctified_creature!, { sysContent: sys });
    expect(sanctifiedData.alignment).toBe('CG');
    expect(sanctifiedData.subtypes).not.toContain('evil');
    expect(sanctifiedData.subtypes).toContain('good');
    expect(sanctifiedData.appliedTemplateIds).not.toContain('fiendish');
    expect(sanctifiedData.appliedTemplateIds).toContain('sanctified_creature');
    expect(sanctifiedData.damageReduction?.bypassTags).toEqual(['evil']);
    expect(sanctifiedData.levelAdjustment).toBe(2);

    state = setDnD35EntityData(state, heroId, {
      ...sanctifiedData,
      feats: [
        ...sanctifiedData.feats,
        'vow_of_nonviolence',
        'vow_of_peace',
        'nimbus_of_light',
        'stigmata',
        'lliiras_blessing'
      ]
    });
    state = syncActorResourcePoolsComponent(state, heroId, getDnD35EntityData(state, heroId), sys);
    state = syncActorInvariantTracksFromEntityData(state, heroId);

    // Alignment shift to LE breaks Sanctified alignment invariant!
    const corruptState = evaluateActorAlignmentInvariants(
      setDnD35EntityData(state, heroId, { ...getDnD35EntityData(state, heroId), alignment: 'LE' }),
      heroId
    );
    expect(isInvariantTrackActive(corruptState, heroId, 'sanctified_alignment')).toBe(false);

    // 2. Verify VoN +4 Save DC on nonlethal spell tags
    const sleepSpell = sys.spells.sleep!;
    const sleepTags = projectSpellEffectTags(sleepSpell);
    expect(sleepTags).toContain('damage_mode:nonlethal');
    const dcBonus = resolveActorSaveDcBonusFromModifiers(
      getDnD35EntityData(state, heroId),
      sys,
      [],
      undefined,
      sleepTags
    );
    expect(dcBonus).toBe(4);

    // 3. Setup nearby Evil Hostile Goblin Orc Fighter (wielding longsword) at (6, 5)
    const { state: s2, entityId: evilId } = createBaseTurnBasedActor(state, {
      name: 'Evil Marauder',
      factionId: 'monsters',
      x: 6,
      y: 5
    });
    state = applyCharacterCreationToPlayer(s2, evilId, {
      characterName: 'Evil Marauder',
      raceId: 'human',
      classId: 'fighter',
      alignment: 'CE',
      abilityMethod: 'point_buy',
      pointBuyBudget: 25,
      baseAbilityScores: { str: 14, dex: 12, con: 12, int: 10, wis: 10, cha: 8 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { climb: 4, swim: 4 },
      selectedFeats: ['power_attack', 'cleave', 'toughness'],
      knownSpells: [],
      equipmentMode: 'standard',
      equipmentPackageId: 'fighter_sword_shield'
    });
    // Give poison immunity to confirm Touch of Golden Ice Ravage bypasses it vs Evil!
    const evilBase = getDnD35EntityData(state, evilId);
    state = setDnD35EntityData(state, evilId, { ...evilBase, immunities: ['poison'] });

    // Trigger proximity Aura of Menace + Aura of Calm with forced nat 1 save -> both apply, including 'calmed' condition & VoN +4 DC (10 + 0 + 4 CHA + 4 VoN = 18)!
    state = evaluatePeaceAndMenaceAuras(state, evilId, { forcedSaveRoll: 1 });
    const evilStatusesAfterAura = getComponent(state, evilId, ComponentType.StatusEffects);
    expect(evilStatusesAfterAura?.activeEffects.some((e) => e.effectId === 'aura_of_menace')).toBe(true);
    expect(evilStatusesAfterAura?.activeEffects.some((e) => e.effectId === 'calmed')).toBe(true);
    expect(getDnD35EntityData(state, evilId).conditions).toContain('calmed');
    expect(state.messages.some((m) => m.text.includes('Aura of Calm (DC 18)'))).toBe(true);

    // Evil Marauder hits Hero -> Aura of Menace breaks & Shatter Weapons destroys Evil's weapon on forced fail (nat 1)
    const preCombatEvilEquip = getComponent(state, evilId, ComponentType.Equipment) as EquipmentComponent;
    const wieldedWeaponId = preCombatEvilEquip.slots.find((s) => s.slotType === 'main_hand')?.equippedItem;
    expect(wieldedWeaponId).toBeDefined();

    const evilDag = evaluateDnD35eEntityDAG(state, evilId)!;
    const heroDag = evaluateDnD35eEntityDAG(state, heroId)!;
    const hitByEvil = executeCombatStrikeExchange({
      state,
      attackerId: evilId,
      defenderId: heroId,
      strike: evilDag.attackRoutine.strikes[0]!,
      strikeIndex: 0,
      totalStrikes: 1,
      attackerData: evilDag.dndData,
      defenderData: heroDag.dndData,
      attackerSelfTags: evilDag.selfTags,
      defenderSelfTags: heroDag.selfTags,
      attackerEval: evilDag,
      defenderEval: heroDag,
      defenderHpRemaining: 40,
      cleavesUsedThisTurn: 0,
      forcedAttackRoll: 20,
      forcedRiderSaveRoll: 1
    });
    expect(hitByEvil.hit).toBe(true);
    state = hitByEvil.state;

    // Aura of Menace broke on hit and recorded 24h immunity
    const evilStatusesPostHit = getComponent(state, evilId, ComponentType.StatusEffects);
    expect(evilStatusesPostHit?.activeEffects.some((e) => e.effectId === 'aura_of_menace')).toBe(false);
    expect(Object.keys(getDnD35EntityData(state, evilId).auraImmunityUntilTurnBySource ?? {}).length).toBeGreaterThan(0);

    // Goblin weapon shattered!
    const postCombatEvilEquip = getComponent(state, evilId, ComponentType.Equipment) as EquipmentComponent;
    expect(postCombatEvilEquip.slots.find((s) => s.slotType === 'main_hand')?.equippedItem).toBeNull();

    // Light Ray pool attack hits Evil foe
    state = runActorTurnStart(state, heroId);
    const rayRes = executeDnD35eResourcePoolAbility(state, heroId, 'light_ray', {
      targetEntityId: evilId,
      forcedSaveRoll: 20
    });
    expect(rayRes.success).toBe(true);
    state = rayRes.state;
    const evilHpPostRay = getComponent(state, evilId, ComponentType.Fighter)!.hp;
    expect(evilHpPostRay).toBeLessThan(40);

    // Stigmata sacrifices 2 CON to heal self HP (fresh turn)
    state = runActorTurnStart(state, heroId);
    const heroHpBeforeStig = getComponent(state, heroId, ComponentType.Fighter)!.hp;
    const stigmataRes = executeDnD35eResourcePoolAbility(state, heroId, 'stigmata_martyr_touch', {
      targetEntityId: heroId,
      sacrificeSteps: 1
    });
    expect(stigmataRes.success).toBe(true);
    state = stigmataRes.state;
    expect(getDnD35EntityData(state, heroId).abilityScores.con.damage).toBe(2);
    expect(getComponent(state, heroId, ComponentType.Fighter)!.hp).toBeGreaterThanOrEqual(heroHpBeforeStig);

    // Nonlethal unarmed Touch of Golden Ice vs Evil deals DEX damage despite poison immunity!
    const heroDagForIce = evaluateDnD35eEntityDAG(state, heroId)!;
    const unarmedStrike = {
      ...heroDagForIce.attackRoutine.strikes[0]!,
      weaponId: 'unarmed_strike',
      baseWeaponId: 'unarmed_strike'
    };
    const iceRes = executeCombatStrikeExchange({
      state,
      attackerId: heroId,
      defenderId: evilId,
      strike: unarmedStrike,
      strikeIndex: 0,
      totalStrikes: 1,
      attackerData: heroDagForIce.dndData,
      defenderData: getDnD35EntityData(state, evilId),
      attackerSelfTags: heroDagForIce.selfTags,
      defenderSelfTags: evaluateDnD35eEntityDAG(state, evilId)!.selfTags,
      attackerEval: heroDagForIce,
      defenderEval: evaluateDnD35eEntityDAG(state, evilId)!,
      defenderHpRemaining: evilHpPostRay,
      cleavesUsedThisTurn: 0,
      forcedAttackRoll: 20,
      forcedRiderSaveRoll: 1
    });
    expect(iceRes.hit).toBe(true);
    state = iceRes.state;
    const dexDmgInitial = getDnD35EntityData(state, evilId).abilityScores.dex.damage;
    expect(dexDmgInitial).toBeGreaterThan(0);
    const ravageEff = getComponent(state, evilId, ComponentType.StatusEffects)?.activeEffects.find(
      (e) => e.progressionState?.payloadId === 'golden_ice_ravage'
    );
    expect(ravageEff).toBeDefined();
    // Secondary ravage save triggers via status progression and deals additional 2d6+ DEX damage on fail!
    state = resolveDnD35eAfflictionStage(state, evilId, ravageEff!, undefined, { forcedSaveRoll: 1 }).state;
    expect(getDnD35EntityData(state, evilId).abilityScores.dex.damage).toBeGreaterThan(dexDmgInitial);

    // Lliira's Blessing: fail Will save against brain_lock/hold -> records pendingSaveRetry -> succeeds on turn start
    const failedSave = resolveActorSavingThrow({
      state,
      entityId: heroId,
      saveType: 'will',
      saveModifier: 4,
      dc: 20,
      forcedNaturalRoll: 1,
      effectId: 'paralyzed',
      effectTags: ['effect:paralysis', 'descriptor:mind_affecting'],
      sourceEntityId: evilId
    });
    expect(failedSave.success).toBe(false);
    expect(getDnD35EntityData(failedSave.state, heroId).pendingSaveRetry?.effectId).toBe('paralyzed');
    const withStatus = applyStatusEffect(failedSave.state, heroId, 'paralyzed', 5, evilId);
    const retried = processPendingSaveRetryOnTurnStart(withStatus, heroId, { forcedNaturalRoll: 20 });
    expect(getDnD35EntityData(retried, heroId).pendingSaveRetry).toBeUndefined();
    expect(
      getComponent(retried, heroId, ComponentType.StatusEffects)?.activeEffects.some((e) => e.effectId === 'paralyzed') ??
        false
    ).toBe(false);
  });

  test('Preact UI renders InvariantTrack status cards, Breach Alert Badges, and Exalted filter chip', () => {
    const campaign = cachedCampaign;
    const sys = getDnD35SystemContent(campaign)!;
    const { state: s0, entityId: heroId } = createBaseTurnBasedActor(buildGameState(campaign), {
      name: 'UI Vow Hero',
      isPlayer: true
    });
    let state = applyCharacterCreationToPlayer(s0, heroId, {
      characterName: 'UI Vow Hero',
      raceId: 'human',
      classId: 'monk',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 14, dex: 12, con: 14, int: 12, wis: 16, cha: 14 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { concentration: 4, diplomacy: 4, sense_motive: 4, listen: 4, spot: 4 },
      selectedFeats: ['sacred_vow', 'toughness'],
      knownSpells: []
    });
    const lvl3 = applyLevelUpToActor(state, heroId, {
      classId: 'monk',
      hpMethod: 'fixed',
      addedSkillRanks: { concentration: 1, diplomacy: 1, listen: 1, spot: 1 },
      selectedFeats: []
    }).state;
    const lvl3WithVow = applyLevelUpToActor(lvl3, heroId, {
      classId: 'monk',
      hpMethod: 'fixed',
      addedSkillRanks: { concentration: 1, diplomacy: 1, listen: 1, spot: 1 },
      selectedFeats: ['vow_of_poverty', 'nimbus_of_light']
    }).state;
    state = runActorTurnStart(lvl3WithVow, heroId);

    // Violate via alignment flip and check both Progression tab + Overview badge
    state = evaluateActorAlignmentInvariants(
      setDnD35EntityData(state, heroId, { ...getDnD35EntityData(state, heroId), alignment: 'LE' }),
      heroId
    );
    expect(getActorInvariantTracks(state, heroId).some((t) => t.status === 'violated')).toBe(true);

    const evalRes = evaluateDnD35eEntityDAG(state, heroId);
    const adapter = new DnD35UIAdapter();
    const sheetModel = adapter.getCharacterSheetData({ state, entityId: heroId, evalResult: evalRes });
    const overviewHtml = renderToString(
      h(DnD35eSheetOverviewCol, { state, playerId: heroId, evalResult: evalRes, sheetModel })
    );
    const progHtml = renderToString(h(DnD35eSheetProgressionTab, { state, playerId: heroId }));
    const draftForPicker: CharacterCreationDraft = {
      characterName: 'Preview',
      raceId: 'human',
      classId: 'monk',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 14, dex: 12, con: 14, int: 12, wis: 16, cha: 14 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [],
      knownSpells: []
    };
    const pickerHtml = renderToString(
      h(DnD35eSharedFeatsStep, {
        sys,
        slotSummaryLabel: 'Test Slots',
        totalSlots: 1,
        alreadyOwnedFeatIds: [],
        selectedFeatIds: [],
        prereqCtx: buildCreationDraftPrerequisiteContext(draftForPicker, sys),
        onUpdateSelectedFeats: () => {}
      })
    );

    expect(overviewHtml).toContain('Vow of Poverty Broken');
    expect(progHtml).toContain('Vows, Oaths &amp; Invariants');
    expect(progHtml).toContain('VIOLATED');
    expect(progHtml).toContain('EXALTED');
    expect(pickerHtml).toContain('Exalted');
  });
});
