import { describe, expect, test } from 'bun:test';
import { addComponent, getComponent } from '../../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../../src/core/ecs/ecs_item_promoter.ts';
import { initRNG } from '../../../src/core/rng.ts';
import { createRoundActionBudget } from '../../../src/rulesets/dnd35e/action_economy.ts';
import { evaluateDnD35eEntityDAG } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { resolveDnD35eRangedAttack } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_ranged_adapter.ts';
import { executeDnD35eResourcePoolAbility } from '../../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import {
  consumeArmedDeclaredRollBonus,
  tryExecuteDeclarativeRollReroll
} from '../../../src/rulesets/dnd35e/combat/roll_intervention.ts';
import { resolveActorSavingThrow } from '../../../src/rulesets/dnd35e/combat/saving_throw_resolver.ts';
import { dnd35eRulesetContract } from '../../../src/rulesets/dnd35e/dnd35e_ruleset.ts';
import { executePsionicPower } from '../../../src/rulesets/dnd35e/magic/psionics_resolver.ts';
import { hydratePreparedSpellSlot } from '../../../src/rulesets/dnd35e/magic/spellbook_actions.ts';
import {
  resolveEffectivePoolActionCost,
  syncActorResourcePoolsComponent
} from '../../../src/rulesets/dnd35e/progression/ledger_resource_pools.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { buildActorHotbarSlots } from '../../../src/rulesets/dnd35e/ui/dnd35e_ui_hotbar.ts';
import { processEquipItemIntent } from '../../../src/systems/inventory/equipment_slots.ts';
import {
  ComponentType,
  type FighterComponent,
  type InventoryComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent
} from '../../../src/types/components.types.ts';
import { IntentType } from '../../../src/types/intents/intent.enum.ts';
import { buildClericDraft, createLiveDnD35eActor, levelUpActorTo } from '../../_helpers/dnd35e_live.ts';
import { buildGameState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';

describe('Wave 221B — Batch 5B (Gaps 24–37): Tactical Dials, Universal Roll-Intervention SPOC, Domain Ally Buffs & Bardic Overrides', () => {
  test('Gaps 24, 25 & 26: Power Attack 2H multiplier, Quickstaff Combat Expertise dial bonus & Natural Bond total-HD cap', () => {
    initRNG(22154);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;

    // Gap 24: Power Attack declares twoHandedMultiplier: 2 in JSON
    expect(sys.feats['power_attack']?.effectBundle?.activatedAbilities?.[0]?.variableDial?.twoHandedMultiplier).toBe(2);

    // Gap 25: Quickstaff declares variableDialAdjustments targeting combat_expertise_dial
    expect(sys.feats['quickstaff']?.variableDialAdjustments?.[0]?.targetAbilityId).toBe('combat_expertise_dial');
    expect(sys.feats['quickstaff']?.variableDialAdjustments?.[0]?.minDialPoints).toBe(2);

    const baseState = buildGameState(campaign);
    // Multiclass Fighter 2 / Druid 1 (Total HD 3) with Natural Bond (+3 to animal_companion_effective_level, capped at total HD = 3!)
    const created = createLiveDnD35eActor(
      baseState,
      {
        characterName: 'Warden',
        raceId: 'human',
        classId: 'druid',
        alignment: 'NG',
        abilityMethod: 'point_buy',
        pointBuyBudget: 25,
        baseAbilityScores: { str: 14, dex: 12, con: 14, int: 14, wis: 16, cha: 10 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { handle_animal: 4, survival: 4 },
        selectedFeats: ['natural_bond', 'combat_expertise'],
        knownSpells: [],
        equipmentMode: 'custom',
        customEquipmentItems: [],
        animalCompanionId: 'wolf'
      },
      { isPlayer: true, x: 5, y: 5 }
    );
    let state = levelUpActorTo(created.state, created.entityId, 'fighter', 3, {
      featOverridesByHd: { 3: 'quickstaff' }
    });
    const actorId = created.entityId;

    // Natural Bond: Druid 1 + 3 = 4, capped by total_hd (3) -> effective animal companion level = 3!
    const dnd = getDnD35EntityData(state, actorId);
    expect(dnd.scalingPools?.['animal_companion_effective_level']).toBe(3);

    // Equip quarterstaff and set Combat Expertise dial to 2 -> Quickstaff grants +2 dodge AC!
    const [s1, staffId] = spawnItem(state, 'quarterstaff');
    const inv = getComponent(s1, actorId, ComponentType.Inventory) as InventoryComponent;
    const staffIdx = inv.items.length;
    state = addComponent(s1, actorId, { ...inv, items: [...inv.items, staffId] });
    state = processEquipItemIntent(state, actorId, staffIdx).state;

    const dagDialOff = evaluateDnD35eEntityDAG(state, actorId)!;
    state = addComponent(state, actorId, {
      type: ComponentType.TacticalDoctrine,
      combatExpertiseAmount: 2
    });
    const dagDialOn = evaluateDnD35eEntityDAG(state, actorId)!;
    // Combat Expertise (+2 dodge) + Quickstaff (+2 dodge) = +4 total AC increase!
    expect(dagDialOn.dagResult.acResolution.total - dagDialOff.dagResult.acResolution.total).toBe(4);
  });

  test('Gaps 28–31: Universal Roll-Intervention SPOC (Luck Domain reroll, Protected Destiny nat-1 reroll, anti-recursion & Servant of the Heavens)', () => {
    initRNG(22155);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;
    const baseState = buildGameState(campaign);

    // Create a Good Cleric with Luck + Protection domains + Servant of the Heavens + Protected Destiny
    const draft = buildClericDraft('Fortuna', 'pelor', 'LG');
    const created = createLiveDnD35eActor(
      baseState,
      {
        ...draft,
        deityId: 'fharlanghn',
        alignment: 'NG',
        domains: ['luck', 'protection'],
        selectedFeats: ['servant_of_the_heavens', 'protected_destiny']
      },
      { isPlayer: true, x: 5, y: 5 }
    );
    let state = created.state;
    const actorId = created.entityId;
    state = setDnD35EntityData(state, actorId, {
      ...getDnD35EntityData(state, actorId),
      actionBudget: createRoundActionBudget({ dexModifier: 1 })
    });
    state = syncActorResourcePoolsComponent(state, actorId, getDnD35EntityData(state, actorId), sys);

    // 1. Servant of the Heavens: arm 1-use +1 luck declared roll bonus
    const armRes = executeDnD35eResourcePoolAbility(state, actorId, 'servant_of_the_heavens_luck');
    expect(armRes.success).toBe(true);
    state = armRes.state;
    const consumedBonus = consumeArmedDeclaredRollBonus(state, actorId, 'attack');
    expect(consumedBonus.bonusValue).toBe(1);
    state = consumedBonus.state;
    // Second consumption yields 0 (1-use strictly consumed)
    expect(consumeArmedDeclaredRollBonus(state, actorId, 'attack').bonusValue).toBe(0);

    // 2. Luck Domain reroll on failed attack check + anti-recursion guard
    const poolsBefore = getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(poolsBefore.pools['domain_good_fortune']?.current).toBe(1);

    let rerollCalls = 0;
    const attackReroll = tryExecuteDeclarativeRollReroll({
      state,
      entityId: actorId,
      rollKind: 'attack',
      initialNaturalRoll: 3,
      initialTotal: 7,
      succeeded: false,
      rollLabel: 'Longsword attack',
      rerollFn: () => {
        rerollCalls += 1;
        return { naturalRoll: 17, total: 21, succeeded: true };
      }
    });
    expect(attackReroll.rerolled).toBe(true);
    expect(attackReroll.total).toBe(21);
    expect(rerollCalls).toBe(1);
    state = attackReroll.state;
    expect((getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent).pools['domain_good_fortune']?.current).toBe(0);

    // Anti-recursion guard prevents nested reroll when allowReroll = false
    const blockedNested = tryExecuteDeclarativeRollReroll({
      state,
      entityId: actorId,
      rollKind: 'save',
      initialNaturalRoll: 1,
      initialTotal: 5,
      succeeded: false,
      allowReroll: false,
      rerollFn: () => ({ naturalRoll: 18, total: 22, succeeded: true })
    });
    expect(blockedNested.rerolled).toBe(false);

    // 3. Protected Destiny triggers on natural 1 saving throw via resolveActorSavingThrow
    const nat1Save = resolveActorSavingThrow({
      state,
      entityId: actorId,
      saveType: 'fort',
      saveModifier: 4,
      dc: 12,
      forcedNaturalRoll: 1
    });
    expect(nat1Save.rerolledByFeatureName).toBeDefined();
    expect((getComponent(nat1Save.state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent).pools['protected_destiny_reroll']?.current).toBe(0);
    state = nat1Save.state;

    // 4. Protection Domain Protective Ward targets a chosen ally (or self) via ally target picker
    //    and grants a one-use Cleric-level resistance bonus on the next saving throw only!
    state = levelUpActorTo(state, actorId, 'cleric', 5);
    const hotbarSlots = buildActorHotbarSlots(
      getDnD35EntityData(state, actorId),
      state,
      actorId,
      getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined
    );
    const wardSlot = hotbarSlots.find((s) => s.actionPayload?.id === 'domain_protective_ward');
    expect(wardSlot?.actionPayload?.requiresTargetKind).toBe('ally');
    const intentRes = dnd35eRulesetContract.resolveUseAbility!(state, {
      type: IntentType.UseAbility,
      entityId: actorId,
      effectId: 'pool:domain_protective_ward',
      abilityName: 'Protective Ward'
    });
    expect(intentRes.success).toBe(true);
    expect(intentRes.state.targetingMode?.active).toBe(true);

    const allyCreated = createLiveDnD35eActor(state, buildClericDraft('Ally', 'pelor', 'LG'), {
      isPlayer: false,
      factionId: 'player',
      x: 6,
      y: 5
    });
    state = allyCreated.state;
    const allyId = allyCreated.entityId;
    const wardRes = executeDnD35eResourcePoolAbility(state, actorId, 'domain_protective_ward', {
      targetEntityId: allyId
    });
    expect(wardRes.success).toBe(true);
    const allyStatuses = getComponent(wardRes.state, allyId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    const wardStatus = allyStatuses?.activeEffects.find((e) => e.effectId === 'protective_ward_active');
    expect(wardStatus?.declaredRollBonus?.bonusValue).toBe(5);
    expect(wardStatus?.declaredRollBonus?.bonusType).toBe('resistance');

    // First save receives +5 resistance bonus and consumes Protective Ward
    const save1 = resolveActorSavingThrow({
      state: wardRes.state,
      entityId: allyId,
      saveType: 'will',
      saveModifier: 2,
      dc: 16,
      forcedNaturalRoll: 10
    });
    expect(save1.total).toBe(17);
    expect(save1.success).toBe(true);

    // Second save does NOT receive Protective Ward (+0)
    const save2 = resolveActorSavingThrow({
      state: save1.state,
      entityId: allyId,
      saveType: 'will',
      saveModifier: 2,
      dc: 16,
      forcedNaturalRoll: 10
    });
    expect(save2.total).toBe(12);
    expect(save2.success).toBe(false);
  });

  test('Gaps 32–37: Rapid Inspiration lowers Bardic Music to swift action & Requiem allows Bardic Music to affect Undead allies at half duration', () => {
    initRNG(22156);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;
    const baseState = buildGameState(campaign);

    const bardCreated = createLiveDnD35eActor(
      baseState,
      {
        characterName: 'Orpheus',
        raceId: 'human',
        classId: 'bard',
        alignment: 'CG',
        abilityMethod: 'point_buy',
        pointBuyBudget: 25,
        baseAbilityScores: { str: 10, dex: 14, con: 12, int: 12, wis: 10, cha: 16 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { perform: 4, concentration: 4 },
        selectedFeats: ['rapid_inspiration', 'toughness'],
        knownSpells: [],
        equipmentMode: 'custom',
        customEquipmentItems: []
      },
      { isPlayer: true, x: 5, y: 5 }
    );
    let state = bardCreated.state;
    const bardId = bardCreated.entityId;

    // Grant Requiem feat and high Perform ranks
    const bardDnd = getDnD35EntityData(state, bardId);
    state = setDnD35EntityData(state, bardId, {
      ...bardDnd,
      feats: [...bardDnd.feats, 'requiem'],
      skillRanks: { ...bardDnd.skillRanks, perform: 8 },
      actionBudget: createRoundActionBudget({ dexModifier: 2 })
    });
    state = syncActorResourcePoolsComponent(state, bardId, getDnD35EntityData(state, bardId), sys);

    // Rapid Inspiration overrides bardic_music action cost from 'standard' -> 'swift'!
    const pools = getComponent(state, bardId, ComponentType.ResourcePool) as ResourcePoolComponent;
    const costRes = resolveEffectivePoolActionCost(state, bardId, 'bardic_music', pools.pools['bardic_music'], sys);
    expect(costRes.actionCost).toBe('swift');

    // Spawn an allied Undead creature within 15 ft
    const allyUndead = createLiveDnD35eActor(state, buildClericDraft('LichAlly', 'nerull', 'NE'), {
      isPlayer: false,
      factionId: 'player',
      x: 6,
      y: 5
    });
    state = allyUndead.state;
    const undeadId = allyUndead.entityId;
    state = setDnD35EntityData(state, undeadId, {
      ...getDnD35EntityData(state, undeadId),
      creatureType: 'undead'
    });

    // Activate Bardic Music (Inspire Courage): swift action leaves standardRemaining === 1,
    // AND Requiem lets the undead ally receive inspire_courage_active at half duration (floor(5 * 0.5) = 2 rounds)!
    const musicRes = executeDnD35eResourcePoolAbility(state, bardId, 'bardic_music');
    expect(musicRes.success).toBe(true);
    state = musicRes.state;

    expect(getDnD35EntityData(state, bardId).actionBudget?.standardRemaining).toBe(1);
    expect(getDnD35EntityData(state, bardId).actionBudget?.swiftRemaining).toBe(0);

    const bardBuff = (getComponent(state, bardId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined)?.activeEffects.find(
      (e) => e.effectId === 'inspire_courage_active'
    );
    const undeadBuff = (getComponent(state, undeadId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined)?.activeEffects.find(
      (e) => e.effectId === 'inspire_courage_active'
    );
    expect(bardBuff?.duration).toBe(5);
    expect(undeadBuff).toBeDefined();
    expect(undeadBuff?.duration).toBe(2);
  });

  test('Live regressions: Oaken Resilience Wild Shape spend, Protection Devotion alignment/stacking, Shadow Veil reserve, Psychic Luck, ranged roll-intervention & item rerolls', () => {
    initRNG(22157);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const baseSys = getDnD35SystemContent(campaign)!;
    const customCampaign = {
      ...campaign,
      items: {
        ...campaign.items,
        test_lucky_charm: {
          id: 'test_lucky_charm',
          name: 'Talisman of Fate',
          glyph: '"',
          fg: '#ffd166',
          bg: 'transparent',
          category: 'armor' as const,
          weight: 1,
          baseValue: 3000,
          equippable: {
            slot: 'neck' as const,
            attackBonus: 0,
            defenseBonus: 0,
            maxHpBonus: 0,
            carryBonus: 0
          }
        }
      },
      systemContent: {
        ...(campaign.systemContent ?? {}),
        items: {
          ...baseSys.items,
          test_lucky_charm: {
            ...baseSys.items['amulet_of_health_plus2']!,
            id: 'test_lucky_charm',
            name: 'Talisman of Fate',
            effectBundle: {
              bundleId: 'item_lucky_charm',
              name: 'Talisman of Fate',
              category: 'item' as const,
              usageMode: 'activated' as const,
              modifiers: [],
              ruleOverrides: [],
              grantedTags: [],
              grantedFeats: [],
              virtualFeatGrants: [],
              classSkillsAdded: [],
              immunities: [],
              vulnerabilities: [],
              energyResistances: {},
              energyAbsorption: {},
              activatedAbilities: [],
              resourcePool: {
                poolId: 'item_lucky_charm_reroll',
                maxBase: 1,
                refreshCycle: 'daily' as const,
                actionCost: 'free' as const,
                poolAction: {
                  kind: 'roll_reroll' as const,
                  eligibleRollKinds: ['save' as const],
                  triggerCondition: { onFailureOnly: true },
                  resolutionPolicy: 'accept_second' as const,
                  actionCost: 'free' as const,
                  costPerUse: 1
                }
              }
            }
          }
        }
      }
    };
    const sys = getDnD35SystemContent(customCampaign)!;
    const baseState = buildGameState(customCampaign);

    // 1. Oaken Resilience spends 1 Wild Shape charge and blocks when Wild Shape is depleted
    const druidCreated = createLiveDnD35eActor(
      baseState,
      {
        characterName: 'Barkskin',
        raceId: 'human',
        classId: 'druid',
        alignment: 'NG',
        abilityMethod: 'point_buy',
        pointBuyBudget: 25,
        baseAbilityScores: { str: 12, dex: 12, con: 14, int: 10, wis: 16, cha: 10 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { concentration: 4, survival: 4 },
        selectedFeats: ['toughness', 'improved_initiative'],
        knownSpells: [],
        equipmentMode: 'custom',
        customEquipmentItems: [],
        animalCompanionId: 'wolf'
      },
      { isPlayer: true, x: 5, y: 5 }
    );
    let dState = levelUpActorTo(druidCreated.state, druidCreated.entityId, 'druid', 5, {
      featOverridesByHd: { 3: 'oaken_resilience' }
    });
    const druidId = druidCreated.entityId;
    const wsBefore = (getComponent(dState, druidId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
      'wild_shape'
    ]?.current;
    expect(wsBefore).toBe(1);

    const oakOk = executeDnD35eResourcePoolAbility(dState, druidId, 'oaken_resilience');
    expect(oakOk.success).toBe(true);
    dState = oakOk.state;
    expect(
      (getComponent(dState, druidId, ComponentType.ResourcePool) as ResourcePoolComponent).pools['wild_shape']?.current
    ).toBe(0);

    const oakEmpty = executeDnD35eResourcePoolAbility(dState, druidId, 'oaken_resilience');
    expect(oakEmpty.success).toBe(false);

    // 2. Protection Devotion: repeatable stacking (2 copies -> max 2) & Good=sacred vs Evil=profane AC bonus
    const goodCleric = createLiveDnD35eActor(baseState, buildClericDraft('Aegis', 'pelor', 'LG'), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    let gState = setDnD35EntityData(goodCleric.state, goodCleric.entityId, {
      ...getDnD35EntityData(goodCleric.state, goodCleric.entityId),
      feats: ['protection_devotion', 'protection_devotion']
    });
    gState = syncActorResourcePoolsComponent(gState, goodCleric.entityId, getDnD35EntityData(gState, goodCleric.entityId), sys);
    expect(
      (getComponent(gState, goodCleric.entityId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
        'protection_devotion'
      ]?.max
    ).toBe(2);
    const goodDevRes = executeDnD35eResourcePoolAbility(gState, goodCleric.entityId, 'protection_devotion');
    expect(goodDevRes.success).toBe(true);
    const goodDevMod = getDnD35EntityData(goodDevRes.state, goodCleric.entityId).statModifiers?.find(
      (m) => m.sourceId === 'protection_devotion:protection_devotion_ac'
    );
    expect(goodDevMod?.bonusType).toBe('sacred');

    const evilCleric = createLiveDnD35eActor(baseState, buildClericDraft('Malice', 'nerull', 'NE'), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    let eState = setDnD35EntityData(evilCleric.state, evilCleric.entityId, {
      ...getDnD35EntityData(evilCleric.state, evilCleric.entityId),
      feats: ['protection_devotion']
    });
    eState = syncActorResourcePoolsComponent(eState, evilCleric.entityId, getDnD35EntityData(eState, evilCleric.entityId), sys);
    const evilDevRes = executeDnD35eResourcePoolAbility(eState, evilCleric.entityId, 'protection_devotion');
    expect(evilDevRes.success).toBe(true);
    const evilDevMod = getDnD35EntityData(evilDevRes.state, evilCleric.entityId).statModifiers?.find(
      (m) => m.sourceId === 'protection_devotion:protection_devotion_ac'
    );
    expect(evilDevMod?.bonusType).toBe('profane');

    // 3. Shadow Veil reserve feat: requires available Lv 2+ Illusion spell, applies shadow_veil_obscured, blocks when spent
    const wizCreated = createLiveDnD35eActor(
      baseState,
      {
        characterName: 'Umbra',
        raceId: 'human',
        classId: 'wizard',
        alignment: 'N',
        abilityMethod: 'point_buy',
        pointBuyBudget: 25,
        baseAbilityScores: { str: 8, dex: 14, con: 12, int: 18, wis: 10, cha: 10 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { concentration: 4, spellcraft: 4 },
        selectedFeats: ['shadow_veil', 'toughness'],
        knownSpells: ['invisibility', 'magic_missile'],
        equipmentMode: 'custom',
        customEquipmentItems: []
      },
      { isPlayer: true, x: 5, y: 5 }
    );
    let wState = levelUpActorTo(wizCreated.state, wizCreated.entityId, 'wizard', 3);
    const wizId = wizCreated.entityId;
    wState = hydratePreparedSpellSlot(wState, wizId, 'wizard', 'invisibility', 2);
    const svFoe = createLiveDnD35eActor(wState, buildClericDraft('Target', 'gruumsh', 'CE'), {
      isPlayer: false,
      factionId: 'monster',
      x: 7,
      y: 5
    });
    wState = svFoe.state;
    const svFoeId = svFoe.entityId;
    wState = setDnD35EntityData(wState, svFoeId, {
      ...getDnD35EntityData(wState, svFoeId),
      abilityScores: {
        ...getDnD35EntityData(wState, svFoeId).abilityScores,
        wis: { base: 1, damage: 0, drain: 0, penalty: 0 }
      }
    });
    const svRes = executeDnD35eResourcePoolAbility(wState, wizId, 'shadow_veil', { targetEntityId: svFoeId });
    expect(svRes.success).toBe(true);
    // Now expend all prepared wizard slots -> Shadow Veil must fail!
    const wDnd = getDnD35EntityData(wState, wizId);
    const wizBook = wDnd.spellbooksByClass?.['wizard']!;
    const spentWizState = setDnD35EntityData(wState, wizId, {
      ...wDnd,
      spellbooksByClass: {
        ...wDnd.spellbooksByClass,
        wizard: {
          ...wizBook,
          preparedSlots: (wizBook.preparedSlots ?? []).map((s) => ({ ...s, expended: true }))
        }
      }
    });
    const svBlocked = executeDnD35eResourcePoolAbility(spentWizState, wizId, 'shadow_veil', { targetEntityId: svFoeId });
    expect(svBlocked.success).toBe(false);

    // 4. Psychic Luck: triggers on below-average power damage roll, does NOT waste charge on above-average roll,
    //    and triggers on failed ML check vs Power Resistance via live executePsionicPower
    const psiActor = createLiveDnD35eActor(baseState, buildClericDraft('Psionist', 'pelor', 'LG'), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    let pState = levelUpActorTo(psiActor.state, psiActor.entityId, 'cleric', 9);
    const psiId = psiActor.entityId;
    pState = setDnD35EntityData(pState, psiId, {
      ...getDnD35EntityData(pState, psiId),
      feats: [...getDnD35EntityData(pState, psiId).feats, 'psychic_luck'],
      knownPsionicPowersByClass: { psion: ['energy_current'] },
      actionBudget: createRoundActionBudget({ dexModifier: 1 })
    });
    pState = syncActorResourcePoolsComponent(pState, psiId, getDnD35EntityData(pState, psiId), sys);
    const pPools = getComponent(pState, psiId, ComponentType.ResourcePool) as ResourcePoolComponent;
    pState = addComponent(pState, psiId, {
      ...pPools,
      pools: {
        ...pPools.pools,
        power_points: {
          poolId: 'power_points',
          label: 'Power Points',
          current: 40,
          max: 40,
          refreshCycle: 'rest_8h'
        }
      }
    });

    // Above-average roll (35 >= 31.5 expected avg for 9d6) must NOT consume Psychic Luck
    const aboveAvg = tryExecuteDeclarativeRollReroll({
      state: pState,
      entityId: psiId,
      rollKind: 'power_damage',
      initialNaturalRoll: 35,
      initialTotal: 35,
      expectedAverage: 31.5,
      succeeded: false,
      rerollFn: () => ({ naturalRoll: 40, total: 40, succeeded: true })
    });
    expect(aboveAvg.rerolled).toBe(false);
    expect(
      (getComponent(aboveAvg.state, psiId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
        'psychic_luck_reroll'
      ]?.current
    ).toBe(1);

    // Below-average roll (20 < 31.5) triggers Psychic Luck reroll and consumes charge
    const belowAvg = tryExecuteDeclarativeRollReroll({
      state: pState,
      entityId: psiId,
      rollKind: 'power_damage',
      initialNaturalRoll: 20,
      initialTotal: 20,
      expectedAverage: 31.5,
      succeeded: false,
      rerollFn: () => ({ naturalRoll: 36, total: 36, succeeded: true })
    });
    expect(belowAvg.rerolled).toBe(true);
    expect(belowAvg.total).toBe(36);
    expect(
      (getComponent(belowAvg.state, psiId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
        'psychic_luck_reroll'
      ]?.current
    ).toBe(0);

    // Live executePsionicPower against high-PR foe triggers Psychic Luck on failed ML check vs PR
    const prFoe = createLiveDnD35eActor(pState, buildClericDraft('GolemFoe', 'gruumsh', 'CE'), {
      isPlayer: false,
      factionId: 'monster',
      x: 7,
      y: 5
    });
    pState = prFoe.state;
    const prFoeId = prFoe.entityId;
    pState = setDnD35EntityData(pState, prFoeId, {
      ...getDnD35EntityData(pState, prFoeId),
      powerResistance: 35
    });
    const fPrFoe = getComponent(pState, prFoeId, ComponentType.Fighter) as FighterComponent;
    pState = addComponent(pState, prFoeId, { ...fPrFoe, hp: 100, maxHp: 100 });
    const psiExec = executePsionicPower(pState, psiId, { x: 7, y: 5, z: 0 }, {
      powerId: 'energy_current',
      isPsiLikeAbility: false,
      manifesterLevelOverride: 9
    });
    expect(psiExec.success).toBe(true);
    expect(
      (getComponent(psiExec.state, psiId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
        'psychic_luck_reroll'
      ]?.current
    ).toBe(0);

    // 5. Live resolveDnD35eRangedAttack consumes armed declaredRollBonus & triggers roll_reroll on miss
    const archerCreated = createLiveDnD35eActor(
      baseState,
      {
        ...buildClericDraft('Archer', 'fharlanghn', 'NG'),
        domains: ['luck', 'travel'],
        selectedFeats: ['servant_of_the_heavens', 'toughness']
      },
      { isPlayer: true, x: 5, y: 5 }
    );
    let rState = archerCreated.state;
    const archerId = archerCreated.entityId;
    rState = syncActorResourcePoolsComponent(rState, archerId, getDnD35EntityData(rState, archerId), sys);
    const rTarget = createLiveDnD35eActor(rState, buildClericDraft('Dummy', 'gruumsh', 'CE'), {
      isPlayer: false,
      factionId: 'monster',
      x: 8,
      y: 5
    });
    rState = rTarget.state;
    const rTargetId = rTarget.entityId;

    const armedArcher = executeDnD35eResourcePoolAbility(rState, archerId, 'servant_of_the_heavens_luck');
    expect(armedArcher.success).toBe(true);
    rState = armedArcher.state;
    const rangedRes = resolveDnD35eRangedAttack(rState, archerId, rTargetId, {
      distanceFt: 15,
      rangeIncrementFt: 60,
      weaponCategory: 'projectile',
      weaponDice: '1d8',
      ammoRemaining: 10,
      forcedAttackRoll: 2
    });
    expect(rangedRes.allowed).toBe(true);
    expect(rangedRes.rerolledMiss).toBe(true);
    // Armed Servant of the Heavens bonus was consumed on the attack
    expect(consumeArmedDeclaredRollBonus(rangedRes.state, archerId, 'attack').consumedCount).toBe(0);
    // Good Fortune pool charge was consumed by the miss reroll
    expect(
      (getComponent(rangedRes.state, archerId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
        'domain_good_fortune'
      ]?.current
    ).toBe(0);

    // 6. Equipped item roll_reroll provider is discovered and consumed by tryExecuteDeclarativeRollReroll
    const charmOwner = createLiveDnD35eActor(baseState, buildClericDraft('Charmed', 'pelor', 'LG'), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    const [cS1, charmId] = spawnItem(charmOwner.state, 'test_lucky_charm');
    const cInv = getComponent(cS1, charmOwner.entityId, ComponentType.Inventory) as InventoryComponent;
    let cState = addComponent(cS1, charmOwner.entityId, { ...cInv, items: [...cInv.items, charmId] });
    cState = processEquipItemIntent(cState, charmOwner.entityId, cInv.items.length).state;
    const cPools = getComponent(cState, charmOwner.entityId, ComponentType.ResourcePool) as ResourcePoolComponent;
    cState = addComponent(cState, charmOwner.entityId, {
      ...cPools,
      pools: {
        ...cPools.pools,
        item_lucky_charm_reroll: {
          poolId: 'item_lucky_charm_reroll',
          label: 'Talisman of Fate',
          current: 1,
          max: 1,
          refreshCycle: 'daily'
        }
      }
    });
    const itemReroll = tryExecuteDeclarativeRollReroll({
      state: cState,
      entityId: charmOwner.entityId,
      rollKind: 'save',
      initialNaturalRoll: 3,
      initialTotal: 5,
      succeeded: false,
      rerollFn: () => ({ naturalRoll: 18, total: 20, succeeded: true })
    });
    expect(itemReroll.rerolled).toBe(true);
    expect(itemReroll.rerolledByFeatureName).toBe('Talisman of Fate');
  });
});
