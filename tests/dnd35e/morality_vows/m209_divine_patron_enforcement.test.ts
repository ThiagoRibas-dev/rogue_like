import { describe, expect, test } from 'bun:test';
import { processSelectDialogueOptionIntent } from '../../../src/actions/dialogue.actions.ts';
import { DEED_TAG, PROCEDURAL_HUB_DIALOGUE_ID } from '../../../src/constants/social.constants.ts';
import { addComponent, createEntity, getComponent, removeEntity } from '../../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../../src/core/ecs/ecs_item_promoter.ts';
import { onDnD35eWorldHourElapsed } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts';
import {
  applyCharacterCreationToPlayer,
  type CharacterCreationDraft,
  validateCharacterCreationStep
} from '../../../src/rulesets/dnd35e/character_builder.ts';
import {
  evaluateActorAlignmentInvariants,
  evaluateActorGearInvariants
} from '../../../src/rulesets/dnd35e/combat/invariant_enforcement.ts';
import { executeDnD35eResourcePoolAbility } from '../../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import { executeDnD35eSpellCast } from '../../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { addEntityCurrency } from '../../../src/systems/currency.system.ts';
import { resolveDialogueTree, startDialogue } from '../../../src/systems/dialogue.system.ts';
import {
  buildAnatomyEquipmentSlots,
  processEquipItemIntent,
  processUnequipItemIntent
} from '../../../src/systems/inventory/equipment_slots.ts';
import {
  getActorInvariantTracks,
  isInvariantTrackActive
} from '../../../src/systems/invariant_track.system.ts';
import { runActorTurnStart } from '../../../src/systems/lifecycle.system.ts';
import { performClergyAtonementRite, upsertActorReligion } from '../../../src/systems/religion.system.ts';
import { evaluateWitnessedDeed } from '../../../src/systems/reputation.system.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type InventoryComponent,
  type ReligionComponent
} from '../../../src/types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../../src/types/game-state.types.ts';
import { IntentType } from '../../../src/types/intents/intent.enum.ts';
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

describe('Milestone 209 — D&D 3.5e Cleric Patron Grace, Paladin Code of Conduct, Druid 24h Metal Armor Oath & Clergy Atonement', () => {
  const cachedCampaign = loadCampaignFromDisk('dnd35e-crypt');

  test('Cleric Character Builder validates 1-step deity alignment & domain offerings, blocks opposed-descriptor spells, and suppresses Cleric powers on patron anathema', () => {
    const sys = getDnD35SystemContent(cachedCampaign)!;
    const baseClericDraft: CharacterCreationDraft = {
      characterName: 'Sister Solaris',
      raceId: 'human',
      classId: 'cleric',
      alignment: 'NG',
      deityId: 'pelor',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 12, dex: 12, con: 14, int: 12, wis: 16, cha: 14 },
      selectedAcfs: [],
      domains: ['sun', 'healing'],
      prohibitedSchools: [],
      skillRanks: { concentration: 4, diplomacy: 4, heal: 4, knowledge_religion: 4 },
      selectedFeats: ['extra_turning', 'combat_casting'],
      knownSpells: ['cure_light_wounds', 'protection_from_evil'],
      equipmentMode: 'custom',
      customEquipmentItems: []
    };

    // 1. Valid NG Cleric of Pelor (NG) with Sun & Healing domains passes
    expect(validateCharacterCreationStep(baseClericDraft, 'class', sys).valid).toBe(true);

    // 2. LE Cleric of Pelor fails 1-step alignment rule
    const invalidAlign = validateCharacterCreationStep({ ...baseClericDraft, alignment: 'LE' }, 'class', sys);
    expect(invalidAlign.valid).toBe(false);
    expect(invalidAlign.reason).toContain('within one step');

    // 3. Domain not offered by Pelor (e.g., 'trickery') fails validation
    const invalidDomain = validateCharacterCreationStep(
      { ...baseClericDraft, domains: ['sun', 'trickery'] },
      'class',
      sys
    );
    expect(invalidDomain.valid).toBe(false);
    expect(invalidDomain.reason).toContain('not offered by Pelor');

    // 4. Hydrate live Cleric of Pelor -> ReligionComponent is hydrated and cleric_patron_grace is active
    const { state: s0, entityId: clericId } = createBaseTurnBasedActor(buildGameState(cachedCampaign), {
      name: 'Sister Solaris',
      isPlayer: true
    });
    let state = applyCharacterCreationToPlayer(s0, clericId, baseClericDraft);
    const rel = getComponent(state, clericId, ComponentType.Religion) as ReligionComponent | undefined;
    expect(rel?.deityOrPatronId).toBe('pelor');
    expect(isInvariantTrackActive(state, clericId, 'cleric_patron_grace')).toBe(true);

    // 5. Casting an [Evil] descriptor divine spell (protection_from_good) is blocked by Cleric/Patron alignment restriction!
    const dndWithEvilSpell = getDnD35EntityData(state, clericId);
    state = setDnD35EntityData(state, clericId, {
      ...dndWithEvilSpell,
      knownSpells: [...dndWithEvilSpell.knownSpells, 'protection_from_good'],
      preparedSpells: [...dndWithEvilSpell.preparedSpells, 'protection_from_good']
    });
    state = runActorTurnStart(state, clericId);
    const evilCast = executeDnD35eSpellCast(
      state,
      clericId,
      { x: 5, y: 5, z: 0 },
      { spellId: 'protection_from_good', classId: 'cleric' }
    );
    expect(evilCast.success).toBe(false);
    expect(evilCast.state.messages.some((m) => m.text.includes('opposed to your or your patron deity'))).toBe(true);

    // 6. Violating Pelor's anathema (raising undead / necromancy deed) drops favor to anathema and violates cleric_patron_grace
    state = evaluateWitnessedDeed(state, {
      actorId: clericId,
      deedTags: [DEED_TAG.Necromancy],
      severity: 50,
      polarity: 'negative',
      requireLoSWitnesses: false
    }).state;
    expect(isInvariantTrackActive(state, clericId, 'cleric_patron_grace')).toBe(false);
    const suppressed = getDnD35EntityData(state, clericId).suppressedBundleIds ?? [];
    expect(suppressed).toContain('casting:cleric');
    expect(suppressed).toContain('sun');
    expect(suppressed).toContain('healing');
    expect(suppressed).toContain('turn_undead');

    // 7. While cleric_patron_grace is violated, casting Cure Light Wounds and using Turn Undead are blocked!
    state = runActorTurnStart(state, clericId);
    const blockedHealCast = executeDnD35eSpellCast(
      state,
      clericId,
      { x: 5, y: 5, z: 0 },
      { spellId: 'cure_light_wounds', classId: 'cleric' }
    );
    expect(blockedHealCast.success).toBe(false);
    const blockedTurnUndead = executeDnD35eResourcePoolAbility(state, clericId, 'turn_undead');
    expect(blockedTurnUndead.success).toBe(false);

    // 8. Cleric of an Ideal (deityId omitted) allows any two domains and enforces Cleric's own alignment against [Evil] spells
    const { deityId: _omitDeity, ...idealDraftBase } = baseClericDraft;
    const idealDraft: CharacterCreationDraft = {
      ...idealDraftBase,
      domains: ['sun', 'trickery']
    };
    expect(validateCharacterCreationStep(idealDraft, 'class', sys).valid).toBe(true);
    const { state: sIdeal0, entityId: idealClericId } = createBaseTurnBasedActor(buildGameState(cachedCampaign), {
      name: 'Vespera of the Dawn',
      isPlayer: true
    });
    let idealState = applyCharacterCreationToPlayer(sIdeal0, idealClericId, idealDraft);
    expect(getComponent(idealState, idealClericId, ComponentType.Religion)).toBeUndefined();
    expect(isInvariantTrackActive(idealState, idealClericId, 'cleric_patron_grace')).toBe(true);
    const idealDnd = getDnD35EntityData(idealState, idealClericId);
    idealState = setDnD35EntityData(idealState, idealClericId, {
      ...idealDnd,
      knownSpells: [...idealDnd.knownSpells, 'protection_from_good'],
      preparedSpells: [...idealDnd.preparedSpells, 'protection_from_good']
    });
    idealState = runActorTurnStart(idealState, idealClericId);
    expect(
      executeDnD35eSpellCast(idealState, idealClericId, { x: 5, y: 5, z: 0 }, {
        spellId: 'protection_from_good',
        classId: 'cleric'
      }).success
    ).toBe(false);
  });

  test('Paladin Code of Conduct breaks on dishonorable/evil deed or alignment shift, suppressing Divine Grace, Lay on Hands, and Smite Evil until Atonement', () => {
    const { state: s0, entityId: paladinId } = createBaseTurnBasedActor(buildGameState(cachedCampaign), {
      name: 'Sir Roland',
      isPlayer: true
    });
    let state = applyCharacterCreationToPlayer(s0, paladinId, {
      characterName: 'Sir Roland',
      raceId: 'human',
      classId: 'paladin',
      alignment: 'LG',
      deityId: 'heironeous',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 16, dex: 12, con: 14, int: 10, wis: 14, cha: 16 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { diplomacy: 4, heal: 4, knowledge_religion: 4 },
      selectedFeats: ['power_attack', 'cleave'],
      knownSpells: [],
      equipmentMode: 'custom',
      customEquipmentItems: []
    });

    expect(isInvariantTrackActive(state, paladinId, 'paladin_code_of_conduct')).toBe(true);
    expect(getDnD35EntityData(state, paladinId).suppressedBundleIds ?? []).not.toContain('smite_evil_1');

    // Commit a dishonorable/evil act (Murder / PoisonUse) -> paladin_code_of_conduct is violated
    state = evaluateWitnessedDeed(state, {
      actorId: paladinId,
      deedTags: [DEED_TAG.Murder, DEED_TAG.PoisonUse],
      severity: 50,
      polarity: 'negative',
      requireLoSWitnesses: false
    }).state;
    expect(isInvariantTrackActive(state, paladinId, 'paladin_code_of_conduct')).toBe(false);
    const suppressedAfterFall = getDnD35EntityData(state, paladinId).suppressedBundleIds ?? [];
    expect(suppressedAfterFall).toContain('smite_evil_1');
    expect(suppressedAfterFall).toContain('smite_evil');
    expect(suppressedAfterFall).toContain('lay_on_hands');
    expect(suppressedAfterFall).toContain('divine_grace');
    expect(suppressedAfterFall).toContain('casting:paladin');

    // Smite Evil resource pool ability is blocked while fallen
    state = runActorTurnStart(state, paladinId);
    const blockedSmite = executeDnD35eResourcePoolAbility(state, paladinId, 'smite_evil');
    expect(blockedSmite.success).toBe(false);

    // Spawn an allied Priest of Heironeous and undergo the Rite of Atonement via live dialogue option
    let [sWithPriest, priestId] = createEntity(state);
    sWithPriest = addComponent(sWithPriest, priestId, {
      type: ComponentType.Position,
      x: 6,
      y: 5,
      z: 0
    });
    sWithPriest = addComponent(sWithPriest, priestId, {
      type: ComponentType.Identity,
      name: 'High Chaplain of Heironeous',
      role: 'priest',
      mannerisms: []
    });
    sWithPriest = addComponent(sWithPriest, priestId, {
      type: ComponentType.Tags,
      tags: ['role:priest', 'clergy']
    });
    sWithPriest = upsertActorReligion(sWithPriest, priestId, 'heironeous');
    sWithPriest = addEntityCurrency(sWithPriest, paladinId, 50000).state;
    state = startDialogue(sWithPriest, priestId, PROCEDURAL_HUB_DIALOGUE_ID).state;

    // Navigate to __hub_atonement_counsel__
    const rootTree = resolveDialogueTree(state, PROCEDURAL_HUB_DIALOGUE_ID, priestId)!;
    const rootNode = rootTree.nodes[rootTree.startNodeId]!;
    const counselOpt = rootNode.options.find((o) => o.nextNodeId === '__hub_atonement_counsel__');
    expect(counselOpt).toBeDefined();

    state = processSelectDialogueOptionIntent(state, {
      type: IntentType.SelectDialogueOption,
      entityId: paladinId,
      optionId: counselOpt!.id
    }).state;
    expect(state.activeDialogue?.currentNodeId).toBe('__hub_atonement_counsel__');

    // Select [Undergo Rite of Atonement] ('hub_atonement_counsel_perform')
    state = processSelectDialogueOptionIntent(state, {
      type: IntentType.SelectDialogueOption,
      entityId: paladinId,
      optionId: 'hub_atonement_counsel_perform'
    }).state;

    expect(isInvariantTrackActive(state, paladinId, 'paladin_code_of_conduct')).toBe(true);
    const relAfterAtone = getComponent(state, paladinId, ComponentType.Religion) as ReligionComponent;
    expect(relAfterAtone.penanceDebt).toBe(0);
    expect(getDnD35EntityData(state, paladinId).suppressedBundleIds ?? []).not.toContain('smite_evil');
  });

  test('Druid Oath immediately suppresses casting and Wild Shape when equipping metal armor, keeps 24h lock after unequipping, and auto-recovers after 24 hours', () => {
    const { state: s0, entityId: druidId } = createBaseTurnBasedActor(buildGameState(cachedCampaign), {
      name: 'Sylvanus',
      isPlayer: true
    });
    let state = {
      ...applyCharacterCreationToPlayer(s0, druidId, {
        characterName: 'Sylvanus',
        raceId: 'human',
        classId: 'druid',
        alignment: 'N',
        deityId: 'obad_hai',
        abilityMethod: 'point_buy',
        pointBuyBudget: 32,
        baseAbilityScores: { str: 12, dex: 14, con: 14, int: 12, wis: 16, cha: 12 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { concentration: 4, handle_animal: 4, knowledge_nature: 4, survival: 4 },
        selectedFeats: ['natural_spell', 'toughness'],
        knownSpells: ['cure_light_wounds'],
        animalCompanionId: 'wolf',
        equipmentMode: 'custom',
        customEquipmentItems: []
      }),
      globalTurn: 500
    };

    expect(isInvariantTrackActive(state, druidId, 'druid_oath')).toBe(true);

    // Spawn and equip a metal armor item (chain_shirt has isMetal: true)
    let metalArmorId: EntityId;
    [state, metalArmorId] = spawnItem(state, 'chain_shirt', 0, 0);
    const inv = getComponent(state, druidId, ComponentType.Inventory) as InventoryComponent;
    const armorIdx = inv.items.length;
    state = addComponent(state, druidId, { ...inv, items: [...inv.items, metalArmorId] });

    const equipRes = processEquipItemIntent(state, druidId, armorIdx);
    expect(equipRes.success).toBe(true);
    state = equipRes.state;

    // Druid oath is immediately violated with lockedUntilTurn = 500 + 24 * 600 = 14900
    expect(isInvariantTrackActive(state, druidId, 'druid_oath')).toBe(false);
    const trackDuringWear = getActorInvariantTracks(state, druidId).find((t) => t.trackId === 'druid_oath')!;
    expect(trackDuringWear.status).toBe('violated');
    expect(trackDuringWear.lockedUntilTurn).toBe(500 + 24 * 600);
    expect(getDnD35EntityData(state, druidId).suppressedBundleIds).toContain('casting:druid');
    expect(getDnD35EntityData(state, druidId).suppressedBundleIds).toContain('wild_shape');

    // Druid spellcasting is blocked
    state = runActorTurnStart(state, druidId);
    const blockedCast = executeDnD35eSpellCast(
      state,
      druidId,
      { x: 5, y: 5, z: 0 },
      { spellId: 'cure_light_wounds', classId: 'druid' }
    );
    expect(blockedCast.success).toBe(false);

    // Unequip the metal armor at turn 600 -> still locked for 24 hours after removal (until 600 + 14400 = 15000)!
    state = { ...state, globalTurn: 600 };
    const torsoSlot = (getComponent(state, druidId, ComponentType.Equipment) as EquipmentComponent).slots.find(
      (s) => s.equippedItem === metalArmorId
    );
    expect(torsoSlot).toBeDefined();
    const unequipRes = processUnequipItemIntent(state, druidId, torsoSlot!.id);
    expect(unequipRes.success).toBe(true);
    state = unequipRes.state;

    expect(isInvariantTrackActive(state, druidId, 'druid_oath')).toBe(false);
    const trackAfterUnequip = getActorInvariantTracks(state, druidId).find((t) => t.trackId === 'druid_oath')!;
    expect(trackAfterUnequip.lockedUntilTurn).toBe(600 + 24 * 600);

    // Advance 12 hours (7200 turns -> turn 7800) -> still locked
    state = { ...state, globalTurn: 600 + 12 * 600 };
    state = onDnD35eWorldHourElapsed(state, 12);
    expect(isInvariantTrackActive(state, druidId, 'druid_oath')).toBe(false);

    // Advance full 24 hours (turn 15000) -> automatically reconciles and restores Druid casting & Wild Shape!
    state = { ...state, globalTurn: 600 + 24 * 600 };
    state = onDnD35eWorldHourElapsed(state, 12);
    expect(isInvariantTrackActive(state, druidId, 'druid_oath')).toBe(true);
    expect(getDnD35EntityData(state, druidId).suppressedBundleIds ?? []).not.toContain('casting:druid');
    expect(getDnD35EntityData(state, druidId).suppressedBundleIds ?? []).not.toContain('wild_shape');
  });

  test('Paladin Code breaks on evil companion association and blocks clergy Atonement until the evil companion is dismissed', () => {
    const { state: s0, entityId: paladinId } = createBaseTurnBasedActor(buildGameState(cachedCampaign), {
      name: 'Sir Gareth',
      isPlayer: true
    });
    let state = applyCharacterCreationToPlayer(s0, paladinId, {
      characterName: 'Sir Gareth',
      raceId: 'human',
      classId: 'paladin',
      alignment: 'LG',
      deityId: 'heironeous',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 16, dex: 12, con: 14, int: 10, wis: 14, cha: 16 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { diplomacy: 4, heal: 4, knowledge_religion: 4 },
      selectedFeats: ['power_attack', 'cleave'],
      knownSpells: [],
      equipmentMode: 'custom',
      customEquipmentItems: []
    });

    // Attach a living Lawful Evil companion via ControllerLinkComponent
    const evilCompRes = createBaseTurnBasedActor(state, { name: 'Malakor the Blackguard', x: 6, y: 5 });
    state = evilCompRes.state;
    const evilCompId = evilCompRes.entityId;
    state = addComponent(state, evilCompId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: paladinId,
      linkKind: 'companion'
    });
    const compDnd = getDnD35EntityData(state, evilCompId);
    state = setDnD35EntityData(state, evilCompId, { ...compDnd, alignment: 'LE' });

    state = evaluateActorAlignmentInvariants(state, paladinId);
    expect(isInvariantTrackActive(state, paladinId, 'paladin_code_of_conduct')).toBe(false);

    // Spawn Priest of Heironeous -> Atonement fails while evil companion remains linked
    let [sPriest, priestId] = createEntity(state);
    sPriest = addComponent(sPriest, priestId, { type: ComponentType.Position, x: 5, y: 6, z: 0 });
    sPriest = addComponent(sPriest, priestId, {
      type: ComponentType.Identity,
      name: 'Chaplain Aldous',
      role: 'priest',
      mannerisms: []
    });
    sPriest = upsertActorReligion(sPriest, priestId, 'heironeous');
    state = sPriest;

    const blockedAtone = performClergyAtonementRite(state, priestId, paladinId);
    expect(blockedAtone.success).toBe(false);
    expect(isInvariantTrackActive(blockedAtone.state, paladinId, 'paladin_code_of_conduct')).toBe(false);

    // Dismiss the evil companion -> Clergy Atonement now succeeds cleanly!
    state = removeEntity(blockedAtone.state, evilCompId);
    const restoredAtone = performClergyAtonementRite(state, priestId, paladinId);
    expect(restoredAtone.success).toBe(true);
    expect(isInvariantTrackActive(restoredAtone.state, paladinId, 'paladin_code_of_conduct')).toBe(true);
  });

  test('Druid DesecrateNature breach requires formal Atonement, resists 24h auto-recovery even after gear checks, and restores via nature clergy', () => {
    const { state: s0, entityId: druidId } = createBaseTurnBasedActor(buildGameState(cachedCampaign), {
      name: 'Thorn',
      isPlayer: true
    });
    let state = {
      ...applyCharacterCreationToPlayer(s0, druidId, {
        characterName: 'Thorn',
        raceId: 'human',
        classId: 'druid',
        alignment: 'N',
        deityId: 'obad_hai',
        abilityMethod: 'point_buy',
        pointBuyBudget: 32,
        baseAbilityScores: { str: 12, dex: 14, con: 14, int: 12, wis: 16, cha: 12 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { concentration: 4, handle_animal: 4, knowledge_nature: 4, survival: 4 },
        selectedFeats: ['natural_spell', 'toughness'],
        knownSpells: ['cure_light_wounds'],
        animalCompanionId: 'wolf',
        equipmentMode: 'custom',
        customEquipmentItems: []
      }),
      globalTurn: 500
    };

    // Desecrating nature breaks druid_oath with requiresAtonement: true and NO 24h lockedUntilTurn
    state = evaluateWitnessedDeed(state, {
      actorId: druidId,
      deedTags: [DEED_TAG.DesecrateNature],
      severity: 65,
      polarity: 'negative',
      requireLoSWitnesses: false
    }).state;
    expect(isInvariantTrackActive(state, druidId, 'druid_oath')).toBe(false);
    const trackAfterDeed = getActorInvariantTracks(state, druidId).find((t) => t.trackId === 'druid_oath')!;
    expect(trackAfterDeed.requiresAtonement).toBe(true);
    expect(trackAfterDeed.lockedUntilTurn).toBeUndefined();

    // Carrying/equipping metal armor afterward cannot downgrade a deed breach into a 24h auto-cooldown
    let metalArmorId: EntityId;
    [state, metalArmorId] = spawnItem(state, 'chain_shirt', 0, 0);
    const inv = getComponent(state, druidId, ComponentType.Inventory) as InventoryComponent;
    const armorIdx = inv.items.length;
    state = addComponent(state, druidId, { ...inv, items: [...inv.items, metalArmorId] });
    state = processEquipItemIntent(state, druidId, armorIdx).state;
    const torsoSlot = (getComponent(state, druidId, ComponentType.Equipment) as EquipmentComponent).slots.find(
      (s) => s.equippedItem === metalArmorId
    )!;
    state = processUnequipItemIntent(state, druidId, torsoSlot.id).state;
    state = evaluateActorGearInvariants(state, druidId, { onGearChanged: true });
    const trackAfterMetal = getActorInvariantTracks(state, druidId).find((t) => t.trackId === 'druid_oath')!;
    expect(trackAfterMetal.requiresAtonement).toBe(true);
    expect(trackAfterMetal.lockedUntilTurn).toBeUndefined();

    // Advancing 48 hours does NOT auto-recover a DesecrateNature breach
    state = { ...state, globalTurn: 500 + 48 * 600 };
    state = onDnD35eWorldHourElapsed(state, 48);
    expect(isInvariantTrackActive(state, druidId, 'druid_oath')).toBe(false);

    // Formal Atonement from a priest of Obad-Hai restores druid_oath and resets future gear cooldown behavior
    let [sPriest, priestId] = createEntity(state);
    sPriest = addComponent(sPriest, priestId, { type: ComponentType.Position, x: 5, y: 6, z: 0 });
    sPriest = addComponent(sPriest, priestId, {
      type: ComponentType.Identity,
      name: 'Hierophant Rowan',
      role: 'priest',
      mannerisms: []
    });
    sPriest = upsertActorReligion(sPriest, priestId, 'obad_hai');
    const atoneRes = performClergyAtonementRite(sPriest, priestId, druidId);
    expect(atoneRes.success).toBe(true);
    expect(isInvariantTrackActive(atoneRes.state, druidId, 'druid_oath')).toBe(true);
    const restoredTrack = getActorInvariantTracks(atoneRes.state, druidId).find((t) => t.trackId === 'druid_oath')!;
    expect(restoredTrack.requiresAtonement).toBe(false);
  });
});
