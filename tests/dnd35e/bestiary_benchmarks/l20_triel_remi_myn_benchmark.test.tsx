import { describe, expect, test } from 'bun:test';
import { h } from 'preact';
import renderToString from 'preact-render-to-string';
import { addComponent, createEntity, getComponent, removeEntity } from '../../../src/core/ecs/ecs_core.ts';
import { refreshResourcePools } from '../../../src/core/ecs/ecs_lifecycle.ts';
import { PresentationDomain } from '../../../src/core/presentation_queue.ts';
import { DnD35eQuickcastOverlay } from '../../../src/rendering/ui/cartridges/dnd35e/DnD35eQuickcastOverlay.tsx';
import { DnD35eSheetAttacksCol } from '../../../src/rendering/ui/cartridges/dnd35e/DnD35eSheetAttacksCol.tsx';
import { DnD35eSheetCompanionsTab } from '../../../src/rendering/ui/cartridges/dnd35e/DnD35eSheetCompanionsTab.tsx';
import { uiStore } from '../../../src/rendering/ui/core/ui_store.ts';
import { PendingReactionPromptModal } from '../../../src/rendering/ui/modals/PendingReactionPromptModal.tsx';
import { onDnD35eStatusEffectExpired } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_active_effects.ts';
import {
  processDnD35eDamage,
  resolveDnD35eMeleeAttack
} from '../../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import {
  applyCharacterCreationToPlayer,
  applyLevelUpToActor,
  type CharacterCreationDraft,
  type LevelUpChoice
} from '../../../src/rulesets/dnd35e/character_builder.ts';
import { resolveSlipperyFloorStepHazard } from '../../../src/rulesets/dnd35e/combat/floor_hazard_resolver.ts';
import {
  evaluateHarrierBaffleOnTurnStart,
  executeHarrierHarryCommand,
  findActiveHarrierCompanion,
  HARRIED_STATUS_ID
} from '../../../src/rulesets/dnd35e/combat/harrier_orders.ts';
import { computeActorInitiatorLevel } from '../../../src/rulesets/dnd35e/combat/initiator.ts';
import { executeDnD35eManeuverInitiation } from '../../../src/rulesets/dnd35e/combat/maneuver_resolver.ts';
import { executeDnD35eResourcePoolAbility } from '../../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import { resolveActorSavingThrow } from '../../../src/rulesets/dnd35e/combat/saving_throw_resolver.ts';
import { bindCohortEntityToMaster } from '../../../src/rulesets/dnd35e/companions.ts';
import { dnd35eRulesetContract } from '../../../src/rulesets/dnd35e/dnd35e_ruleset.ts';
import { applyWorkbenchEnchantment, attachSocketToItem } from '../../../src/rulesets/dnd35e/equipment/item_crafting.ts';
import { syncActorResourcePoolsComponent } from '../../../src/rulesets/dnd35e/level_ledger.ts';
import {
  bindActorSoulmeldToChakra,
  executeSoulmeldTeleport,
  reallocateActorEssentia,
  shapeActorSoulmeld
} from '../../../src/rulesets/dnd35e/magic/incarnum.ts';
import { executePsionicPower } from '../../../src/rulesets/dnd35e/magic/psionics_resolver.ts';
import { executeDnD35eSpellCast } from '../../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { resolveSpellEffectiveCasterLevel } from '../../../src/rulesets/dnd35e/magic/spell_modifiers.ts';
import { aggregateProgressionChassis } from '../../../src/rulesets/dnd35e/progression.ts';
import { resolveActorSkillCheckWithReactions } from '../../../src/rulesets/dnd35e/skills/skill_verb_helpers.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { DnD35UIAdapter } from '../../../src/rulesets/dnd35e/ui/dnd35e_ui_adapter.ts';
import { buildDnD35eQuickcastModel } from '../../../src/rulesets/dnd35e/ui/dnd35e_quickcast_model.ts';
import { grantItemToActorInventory } from '../../../src/systems/inventory.system.ts';
import { buildAnatomyEquipmentSlots, processEquipItemIntent } from '../../../src/systems/inventory/equipment_slots.ts';
import { runActorTurnEnd, runActorTurnStart } from '../../../src/systems/lifecycle.system.ts';
import { toggleConsoleStanceGroup } from '../../../src/systems/stance.system.ts';
import { applyStatusEffect } from '../../../src/systems/status-effect.system.ts';
import {
  ComponentType,
  type DelayedDamageBufferComponent,
  type FieldComponent,
  type FighterComponent,
  type InventoryComponent,
  type PositionComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TacticalDeckComponent,
  type TacticalDoctrineComponent
} from '../../../src/types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../../src/types/game-state.types.ts';
import { IntentType } from '../../../src/types/intents/intent.enum.ts';
import { buildGameState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';

/** Open chamber coordinates inside `dnd35e-crypt` (right-hand chamber: x=9..19, y=1..9). */
const CHAMBER_ORIGIN_X = 12;
const CHAMBER_ORIGIN_Y = 5;
const TRIEL_DEITY_ID = 'kiri_jolith';
const TRIEL_EXPECTED_HD = 20;
const TRIEL_EXPECTED_BAB = 17;
const TRIEL_EXPECTED_FORT = 19;
const TRIEL_EXPECTED_REF = 6;
const TRIEL_EXPECTED_WILL = 17;
const TRIEL_EXPECTED_CL = 20;
const TRIEL_EXPECTED_TURNING_MAX = 17;
const TRIEL_EXPECTED_TURNING_LVL = 11;
const MYN_EXPECTED_HD = 14;
const MYN_EXPECTED_ECL = 21;
const MYN_EXPECTED_EFFECTIVE_COHORT_ECL = 18;
const MYN_EXPECTED_BAB = 12;
const MYN_EXPECTED_PR = 24;
const TRIEL_BENCHMARK_GOLD_CP = 10_000_000;

function spawnLiveActorShell(
  stateIn: GameState,
  opts: {
    readonly name: string;
    readonly isPlayer?: boolean;
    readonly factionId?: string;
    readonly x?: number;
    readonly y?: number;
    readonly z?: number;
    readonly mode?: EngineMode;
  }
): { readonly state: GameState; readonly entityId: EntityId } {
  let state: GameState = { ...stateIn, engineMode: opts.mode ?? stateIn.engineMode ?? EngineMode.TurnBased };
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
  state = addComponent(state, entityId, { type: ComponentType.Identity, name: opts.name, mannerisms: [] });
  state = addComponent(state, entityId, {
    type: ComponentType.Position,
    x: opts.x ?? CHAMBER_ORIGIN_X,
    y: opts.y ?? CHAMBER_ORIGIN_Y,
    z: opts.z ?? 0
  });
  state = addComponent(state, entityId, { type: ComponentType.Faction, factionId: opts.factionId ?? 'player' });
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
    baseCapacity: 40,
    currencyBalance: TRIEL_BENCHMARK_GOLD_CP
  });
  state = addComponent(state, entityId, {
    type: ComponentType.Equipment,
    slots: buildAnatomyEquipmentSlots('humanoid_biped')
  });
  state = addComponent(state, entityId, { type: ComponentType.StatusEffects, activeEffects: [] });
  return { state, entityId };
}

function mustLevelUp(state: GameState, actorId: EntityId, choice: LevelUpChoice): GameState {
  const res = applyLevelUpToActor(state, actorId, choice);
  if (!res.success) {
    throw new Error(`Level-up (${choice.classId}) failed: ${res.errorReason ?? 'unknown'}`);
  }
  return res.state;
}

function giveItemToActor(
  state: GameState,
  actorId: EntityId,
  itemId: string,
  equip: boolean
): { readonly state: GameState; readonly itemEntityId: EntityId } {
  const granted = grantItemToActorInventory(state, actorId, itemId, 1);
  let nextState = granted.state;
  const inv = getComponent(nextState, actorId, ComponentType.Inventory) as InventoryComponent;
  const itemIdx = inv.items.length - 1;
  const itemEntityId = inv.items[itemIdx]!;
  if (equip) {
    const eqRes = processEquipItemIntent(nextState, actorId, itemIdx);
    if (!eqRes.success) {
      throw new Error(`Failed to equip ${itemId}: ${eqRes.reason ?? 'unknown'}`);
    }
    nextState = eqRes.state;
  }
  return { state: nextState, itemEntityId };
}

function prepareSpellInBook(
  state: GameState,
  actorId: EntityId,
  classId: string,
  spellId: string,
  spellLevel: number,
  domainSlot = false
): { readonly state: GameState; readonly slotIndex: number } {
  const dnd = getDnD35EntityData(state, actorId);
  const book = dnd.spellbooksByClass?.[classId];
  if (!book) throw new Error(`Missing spellbook ${classId}`);
  const slotIndex = (book.preparedSlots ?? []).length;
  const nextSlots = [
    ...(book.preparedSlots ?? []),
    {
      slotIndex,
      spellLevel,
      preparedSpellId: spellId,
      expended: false,
      ...(domainSlot ? { isDomainSlot: true } : {})
    }
  ];
  const nextState = setDnD35EntityData(state, actorId, {
    ...dnd,
    spellbooksByClass: {
      ...(dnd.spellbooksByClass ?? {}),
      [classId]: {
        ...book,
        preparedSlots: nextSlots,
        preparedSpellIds: Array.from(new Set([...book.preparedSpellIds, spellId]))
      }
    }
  });
  return { state: nextState, slotIndex };
}

/**
 * Builds Level-20 Triel Fitheaben strictly through `applyCharacterCreationToPlayer`,
 * chronological `applyLevelUpToActor` (L2..L20), and authentic workbench enchanting + equipment pipelines (Rule #22):
 * Cleric 4 (Lightbringer) / Ordained Champion 3 / Knight of the Raven 6 / Crusader 1 / Righteous Cohort 6.
 */
function buildTrielFitheabenL20(
  baseState: GameState,
  mode: EngineMode = EngineMode.TurnBased
): {
  readonly state: GameState;
  readonly trielId: EntityId;
  readonly remiId: EntityId;
  readonly longswordId: EntityId;
  readonly shieldId: EntityId;
  readonly fullPlateId: EntityId;
  readonly extendRodId: EntityId;
} {
  const shell = spawnLiveActorShell(baseState, {
    name: 'Triel Fitheaben',
    isPlayer: true,
    x: CHAMBER_ORIGIN_X,
    y: CHAMBER_ORIGIN_Y,
    mode
  });
  let state = shell.state;
  const trielId = shell.entityId;

  // L1: Human Lightbringer Cleric 1 (Domains: War, Healing; ACF: Destroy Undead + Undead Intuition)
  const trielDraft: CharacterCreationDraft = {
    characterName: 'Triel Fitheaben',
    raceId: 'human',
    alignment: 'NG',
    classId: 'cleric',
    deityId: TRIEL_DEITY_ID,
    deityFavoredWeaponId: 'longsword',
    abilityMethod: 'point_buy',
    pointBuyBudget: 36,
    baseAbilityScores: { str: 14, dex: 12, con: 14, int: 14, wis: 18, cha: 18 },
    selectedAcfs: ['cleric_lightbringer_1'],
    domains: ['war', 'healing'],
    prohibitedSchools: [],
    selectedFeats: ['extra_turning', 'extend_spell'],
    skillRanks: { knowledge_religion: 4, diplomacy: 4, concentration: 4, spellcraft: 4, spot: 2 },
    knownSpells: [],
    equipmentPackageId: 'custom',
    equipmentMode: 'custom',
    customEquipmentItems: []
  };
  state = applyCharacterCreationToPlayer(state, trielId, trielDraft);

  // L2..L4: Cleric 2..4 (L3: Persistent Spell; L4: +1 WIS)
  state = mustLevelUp(state, trielId, {
    classId: 'cleric',
    hpMethod: 'average',
    selectedFeats: [],
    addedSkillRanks: { knowledge_religion: 1, diplomacy: 1, concentration: 1, spot: 1 }
  });
  state = mustLevelUp(state, trielId, {
    classId: 'cleric',
    hpMethod: 'average',
    selectedFeats: ['persistent_spell'],
    addedSkillRanks: { knowledge_religion: 1, diplomacy: 1, concentration: 1, spot: 1 }
  });
  state = mustLevelUp(state, trielId, {
    classId: 'cleric',
    hpMethod: 'average',
    abilityScoreIncrease: 'wis',
    selectedFeats: [],
    addedSkillRanks: { knowledge_religion: 1, diplomacy: 2, concentration: 2 }
  });

  // L5..L6: Ordained Champion 1..2
  // OC1: Bonus Domain Law -> Law Devotion; Trade War & Healing granted powers -> Power Attack & Parrying Shield
  state = mustLevelUp(state, trielId, {
    classId: 'ordained_champion',
    hpMethod: 'average',
    addedDomains: ['law'],
    tradedDomainPowers: ['war', 'healing'],
    tradedDomainsForDevotion: [{ domainId: 'law', devotionFeatId: 'law_devotion' }],
    selectedFeats: ['power_attack', 'parrying_shield'],
    addedSkillRanks: { diplomacy: 1, knowledge_religion: 1 }
  });
  // OC2: Diehard [class], Smite, +1 Cleric casting, L6 feat: Practiced Spellcaster (Cleric)
  state = mustLevelUp(state, trielId, {
    classId: 'ordained_champion',
    hpMethod: 'average',
    selectedFeats: ['practiced_spellcaster:cleric'],
    advancedPrestigeTargets: { divine: 'cleric' },
    addedSkillRanks: { concentration: 1, spellcraft: 1 }
  });

  // L7..L12: Knight of the Raven 1..6 (spawns Remi, Smite Undead, re-acquires Turn Undead + Sun, Light Focus, Enduring Life)
  state = mustLevelUp(state, trielId, {
    classId: 'knight_of_the_raven',
    hpMethod: 'average',
    selectedFeats: [],
    addedSkillRanks: { knowledge_religion: 1, spot: 1 }
  });
  state = mustLevelUp(state, trielId, {
    classId: 'knight_of_the_raven',
    hpMethod: 'average',
    abilityScoreIncrease: 'wis',
    selectedFeats: [],
    advancedPrestigeTargets: { divine: 'cleric' },
    addedSkillRanks: { knowledge_religion: 1, diplomacy: 1 }
  });
  state = mustLevelUp(state, trielId, {
    classId: 'knight_of_the_raven',
    hpMethod: 'average',
    selectedFeats: ['divine_metamagic:persistent_spell'],
    advancedPrestigeTargets: { divine: 'cleric' },
    addedSkillRanks: { knowledge_religion: 1, diplomacy: 1 }
  });
  state = mustLevelUp(state, trielId, {
    classId: 'knight_of_the_raven',
    hpMethod: 'average',
    selectedFeats: [],
    advancedPrestigeTargets: { divine: 'cleric' },
    addedSkillRanks: { knowledge_religion: 1, spot: 1 }
  });
  state = mustLevelUp(state, trielId, {
    classId: 'knight_of_the_raven',
    hpMethod: 'average',
    selectedFeats: [],
    advancedPrestigeTargets: { divine: 'cleric' },
    addedSkillRanks: { knowledge_religion: 1, spot: 1 }
  });
  state = mustLevelUp(state, trielId, {
    classId: 'knight_of_the_raven',
    hpMethod: 'average',
    abilityScoreIncrease: 'wis',
    selectedFeats: ['holy_warrior'],
    selectedSkillTricks: ['collector_of_stories'],
    advancedPrestigeTargets: { divine: 'cleric' },
    addedSkillRanks: { knowledge_religion: 1 }
  });

  // L13: Ordained Champion 3 (Channel Spell, Divine Bulwark, +1 Cleric casting)
  state = mustLevelUp(state, trielId, {
    classId: 'ordained_champion',
    hpMethod: 'average',
    selectedFeats: [],
    advancedPrestigeTargets: { divine: 'cleric' },
    addedSkillRanks: { concentration: 1, diplomacy: 1 }
  });

  // L14: Crusader 1 (Steely Resolve 5, Furious Counterstrike, IL 7 -> 4th-level maneuvers + Martial Spirit stance)
  state = mustLevelUp(state, trielId, {
    classId: 'crusader',
    hpMethod: 'average',
    selectedFeats: [],
    selectedManeuvers: [
      'douse_the_flames',
      'mountain_hammer',
      'revitalizing_strike',
      'white_raven_strike',
      'divine_surge'
    ],
    selectedStances: ['martial_spirit'],
    addedSkillRanks: { balance: 2, concentration: 2, diplomacy: 2 }
  });

  // L15..L20: Righteous Cohort of Kiri-Jolith 1..6 (+6 Cleric casting, Bonus Fighter Feats at RC3 & RC6)
  state = mustLevelUp(state, trielId, {
    classId: 'righteous_cohort_of_kiri_jolith',
    hpMethod: 'average',
    selectedFeats: ['extra_granted_maneuver'],
    advancedPrestigeTargets: { divine: 'cleric' },
    addedSkillRanks: { diplomacy: 1, concentration: 1 }
  });
  state = mustLevelUp(state, trielId, {
    classId: 'righteous_cohort_of_kiri_jolith',
    hpMethod: 'average',
    abilityScoreIncrease: 'wis',
    selectedFeats: [],
    advancedPrestigeTargets: { divine: 'cleric' },
    addedSkillRanks: { diplomacy: 1, concentration: 1 }
  });
  state = mustLevelUp(state, trielId, {
    classId: 'righteous_cohort_of_kiri_jolith',
    hpMethod: 'average',
    selectedFeats: ['martial_study:crusaders_strike'],
    advancedPrestigeTargets: { divine: 'cleric' },
    addedSkillRanks: { diplomacy: 1, concentration: 1 }
  });
  state = mustLevelUp(state, trielId, {
    classId: 'righteous_cohort_of_kiri_jolith',
    hpMethod: 'average',
    selectedFeats: ['dragon_cohort'],
    advancedPrestigeTargets: { divine: 'cleric' },
    addedSkillRanks: { diplomacy: 1, concentration: 1 }
  });
  state = mustLevelUp(state, trielId, {
    classId: 'righteous_cohort_of_kiri_jolith',
    hpMethod: 'average',
    selectedFeats: [],
    advancedPrestigeTargets: { divine: 'cleric' },
    addedSkillRanks: { diplomacy: 1, concentration: 1 }
  });
  state = mustLevelUp(state, trielId, {
    classId: 'righteous_cohort_of_kiri_jolith',
    hpMethod: 'average',
    abilityScoreIncrease: 'wis',
    selectedFeats: ['martial_study:leading_the_attack'],
    advancedPrestigeTargets: { divine: 'cleric' },
    addedSkillRanks: { diplomacy: 1, concentration: 1 }
  });

  // Grant Triel authentic mid-Level-20 XP (205,000: above the 190,000 L20 floor, below 210,000 L21) before SRD workbench crafting
  const preCraftF = getComponent(state, trielId, ComponentType.Fighter) as FighterComponent;
  state = addComponent(state, trielId, { ...preCraftF, xp: 205_000 });

  // Equip authentic magic gear + workbench enchanting + Augment Crystal socket + 2x Nightsticks
  const sword = giveItemToActor(state, trielId, 'masterwork_longsword', true);
  state = sword.state;
  const swordPlus3 = applyWorkbenchEnchantment(state, trielId, sword.itemEntityId, {
    kind: 'set_enhancement',
    bonus: 3
  });
  expect(swordPlus3.reason).toBeUndefined();
  expect(swordPlus3.success).toBe(true);
  state = swordPlus3.state;
  const swordKeen = applyWorkbenchEnchantment(state, trielId, sword.itemEntityId, {
    kind: 'add_enhancement',
    enhancementId: 'keen'
  });
  expect(swordKeen.reason).toBeUndefined();
  expect(swordKeen.success).toBe(true);
  state = swordKeen.state;
  const crystal = giveItemToActor(state, trielId, 'crystal_of_return_lesser', false);
  state = crystal.state;
  const socketRes = attachSocketToItem(state, trielId, sword.itemEntityId, crystal.itemEntityId);
  expect(socketRes.reason).toBeUndefined();
  expect(socketRes.success).toBe(true);
  state = socketRes.state;

  const shield = giveItemToActor(state, trielId, 'animated_heavy_steel_shield_plus1', true);
  state = shield.state;
  const shieldPlus3 = applyWorkbenchEnchantment(state, trielId, shield.itemEntityId, {
    kind: 'set_enhancement',
    bonus: 3
  });
  expect(shieldPlus3.reason).toBeUndefined();
  expect(shieldPlus3.success).toBe(true);
  state = shieldPlus3.state;

  const plate = giveItemToActor(state, trielId, 'full_plate_plus1', true);
  state = plate.state;
  const platePlus3 = applyWorkbenchEnchantment(state, trielId, plate.itemEntityId, {
    kind: 'set_enhancement',
    bonus: 3
  });
  expect(platePlus3.reason).toBeUndefined();
  expect(platePlus3.success).toBe(true);
  state = platePlus3.state;

  state = giveItemToActor(state, trielId, 'gauntlets_of_war', true).state;
  state = giveItemToActor(state, trielId, 'belt_of_battle', true).state;
  state = giveItemToActor(state, trielId, 'boots_of_the_unending_journey', true).state;
  state = giveItemToActor(state, trielId, 'goggles_of_night', true).state;
  state = giveItemToActor(state, trielId, 'ring_of_sustenance', true).state;
  state = giveItemToActor(state, trielId, 'reliquary_holy_symbol', true).state;
  const extendRod = giveItemToActor(state, trielId, 'rod_of_metamagic_extend_lesser', false);
  state = extendRod.state;
  // Two Nightsticks in inventory to prove non-stacking under default rules (+4, NOT +8!)
  state = giveItemToActor(state, trielId, 'nightstick', false).state;
  state = giveItemToActor(state, trielId, 'nightstick', false).state;

  const sys = getDnD35SystemContent(state.campaign)!;
  state = syncActorResourcePoolsComponent(state, trielId, getDnD35EntityData(state, trielId), sys);
  state = refreshResourcePools(state, trielId, 'rest_8h');

  const remiId = findActiveHarrierCompanion(state, trielId);
  if (remiId === undefined) {
    throw new Error('Expected Knight of the Raven to spawn Remi (Celestial Raven Harrier).');
  }

  return {
    state,
    trielId,
    remiId,
    longswordId: sword.itemEntityId,
    shieldId: shield.itemEntityId,
    fullPlateId: plate.itemEntityId,
    extendRodId: extendRod.itemEntityId
  };
}

/**
 * Builds RAW-legal Myn (Very Young Iron Dragon 10 RHD + Phrenic + Wyrm of War + OA Monk 2 + Totemist 2 -> 14 HD, ECL 21)
 * via `applyCharacterCreationToPlayer` + chronological `applyLevelUpToActor`, then binds her to L20 Triel via `Dragon Cohort`.
 */
function buildAndBindMynCohort(
  stateIn: GameState,
  trielId: EntityId,
  x: number,
  y: number
): { readonly state: GameState; readonly mynId: EntityId } {
  const spawned = spawnLiveActorShell(stateIn, {
    name: 'Myn',
    isPlayer: false,
    factionId: 'player',
    x,
    y
  });
  let state = spawned.state;
  const mynId = spawned.entityId;

  const mynDraft: CharacterCreationDraft = {
    characterName: 'Myn',
    raceId: 'dragon_iron',
    dragonAgeCategoryId: 'wyrmling',
    startingRacialHdCount: 1,
    templateIds: ['phrenic', 'wyrm_of_war'],
    classId: 'dragon',
    alignment: 'LG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 32,
    baseAbilityScores: { str: 11, dex: 10, con: 13, int: 12, wis: 15, cha: 12 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { concentration: 4, diplomacy: 4, escape_artist: 2, disguise: 2 },
    selectedFeats: ['sacred_vow'],
    knownSpells: [],
    equipmentPackageId: 'custom',
    equipmentMode: 'custom',
    customEquipmentItems: []
  };
  state = applyCharacterCreationToPlayer(state, mynId, mynDraft);

  for (let hd = 2; hd <= 10; hd++) {
    const featChoice: string[] = [];
    if (hd === 3) featChoice.push('vow_of_poverty', 'nimbus_of_light');
    if (hd === 4) featChoice.push('multiattack', 'intuitive_attack');
    if (hd === 6) featChoice.push('improved_multiattack', 'touch_of_golden_ice');
    if (hd === 8) featChoice.push('blind_fight', 'sanctify_natural_attack');
    if (hd === 9) featChoice.push('shape_soulmeld:incarnate_avatar');
    if (hd === 10) featChoice.push('lliiras_blessing');

    state = mustLevelUp(state, mynId, {
      classId: 'dragon',
      hpMethod: 'average',
      ...(hd % 4 === 0 ? { abilityScoreIncrease: 'wis' } : {}),
      addedSkillRanks: { concentration: 1, diplomacy: 1, escape_artist: 1 },
      selectedFeats: featChoice
    });
  }

  // Overwhelming Attack Monk 1..2 (HD 11..12)
  state = mustLevelUp(state, mynId, {
    classId: 'monk',
    hpMethod: 'average',
    addedSkillRanks: { concentration: 1, diplomacy: 1 },
    selectedAcfs: ['monk_overwhelming_attack'],
    selectedFeats: []
  });
  state = mustLevelUp(state, mynId, {
    classId: 'monk',
    hpMethod: 'average',
    abilityScoreIncrease: 'wis',
    addedSkillRanks: { concentration: 1, diplomacy: 1 },
    selectedFeats: ['entangling_exhalation', 'dodge', 'stigmata']
  });

  // Totemist 1..2 (HD 13..14) + Girallon Arms / Blink Shirt / Unicorn Horn + Totem bind + 2 Essentia in Incarnate Avatar
  state = mustLevelUp(state, mynId, {
    classId: 'totemist',
    hpMethod: 'average',
    addedSkillRanks: { concentration: 1, knowledge_nature: 2 },
    selectedFeats: [],
    selectedSoulmelds: ['girallon_arms', 'blink_shirt']
  });
  state = mustLevelUp(state, mynId, {
    classId: 'totemist',
    hpMethod: 'average',
    addedSkillRanks: { concentration: 1, knowledge_nature: 2 },
    selectedFeats: ['vow_of_nonviolence'],
    selectedSoulmelds: ['unicorn_horn']
  });

  const dndPreBind = getDnD35EntityData(state, mynId);
  if (!(dndPreBind.shapedSoulmelds ?? []).includes('girallon_arms')) {
    state = shapeActorSoulmeld(state, mynId, 'girallon_arms').state;
  }
  const bindTotem = bindActorSoulmeldToChakra(state, mynId, 'girallon_arms', 'totem');
  expect(bindTotem.success).toBe(true);
  state = bindTotem.state;

  state = runActorTurnStart(state, mynId);
  const alloc = reallocateActorEssentia(state, mynId, { incarnate_avatar: 2 });
  expect(alloc.success).toBe(true);
  state = alloc.state;

  const cohortBind = bindCohortEntityToMaster(state, trielId, mynId);
  expect(cohortBind.reason).toBeUndefined();
  expect(cohortBind.eligible).toBe(true);
  expect(cohortBind.effectiveCohortEcl).toBe(MYN_EXPECTED_EFFECTIVE_COHORT_ECL);
  return { state: cohortBind.state, mynId };
}

function spawnLivingAndUndeadFoes(
  stateIn: GameState,
  opts: {
    readonly livingPos: { readonly x: number; readonly y: number };
    readonly undeadPos: { readonly x: number; readonly y: number };
  }
): { readonly state: GameState; readonly livingFoeId: EntityId; readonly undeadFoeId: EntityId } {
  const living = spawnLiveActorShell(stateIn, {
    name: 'Armored Warlord',
    factionId: 'monsters',
    x: opts.livingPos.x,
    y: opts.livingPos.y
  });
  let state = applyCharacterCreationToPlayer(living.state, living.entityId, {
    characterName: 'Armored Warlord',
    raceId: 'human',
    alignment: 'LE',
    classId: 'fighter',
    abilityMethod: 'point_buy',
    pointBuyBudget: 28,
    baseAbilityScores: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    selectedFeats: ['power_attack', 'toughness', 'weapon_focus:longsword'],
    skillRanks: { climb: 4, jump: 4 },
    knownSpells: [],
    equipmentPackageId: 'custom',
    equipmentMode: 'custom',
    customEquipmentItems: []
  });
  state = giveItemToActor(state, living.entityId, 'full_plate', true).state;
  state = giveItemToActor(state, living.entityId, 'heavy_steel_shield', true).state;
  state = giveItemToActor(state, living.entityId, 'longsword', true).state;
  const lf = getComponent(state, living.entityId, ComponentType.Fighter) as FighterComponent;
  state = addComponent(state, living.entityId, { ...lf, hp: 300, maxHp: 300 });

  const undead = spawnLiveActorShell(state, {
    name: 'Dread Knight',
    factionId: 'monsters',
    x: opts.undeadPos.x,
    y: opts.undeadPos.y
  });
  state = applyCharacterCreationToPlayer(undead.state, undead.entityId, {
    characterName: 'Dread Knight',
    raceId: 'human',
    alignment: 'LE',
    classId: 'fighter',
    abilityMethod: 'point_buy',
    pointBuyBudget: 28,
    baseAbilityScores: { str: 16, dex: 10, con: 10, int: 10, wis: 10, cha: 14 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    selectedFeats: ['power_attack', 'toughness', 'improved_initiative'],
    skillRanks: { intimidate: 4 },
    knownSpells: [],
    equipmentPackageId: 'custom',
    equipmentMode: 'custom',
    customEquipmentItems: []
  });
  const undeadDnd = getDnD35EntityData(state, undead.entityId);
  state = setDnD35EntityData(state, undead.entityId, {
    ...undeadDnd,
    creatureType: 'undead',
    immunities: Array.from(new Set([...(undeadDnd.immunities ?? []), 'mind_affecting', 'death_effects']))
  });
  const uf = getComponent(state, undead.entityId, ComponentType.Fighter) as FighterComponent;
  state = addComponent(state, undead.entityId, { ...uf, hp: 250, maxHp: 250 });

  return { state, livingFoeId: living.entityId, undeadFoeId: undead.entityId };
}

describe('Phase F.4 (Milestone 198.4) — End-to-End Level-20 Triel / Remi / Myn Benchmark Suite', () => {
  const baseCampaign = loadCampaignFromDisk('dnd35e-crypt');

  test('1. Triel Fitheaben (L20) Authentic Chassis, Non-Stacking Nightsticks, DMM Persist, Metamagic Rod, Crusader Maneuvers & Steely Resolve', () => {
    const startState = buildGameState(baseCampaign);
    const built = buildTrielFitheabenL20(startState);
    let state = built.state;
    const { trielId, extendRodId } = built;

    const dnd = getDnD35EntityData(state, trielId);
    const chassis = aggregateProgressionChassis(dnd.tracks, 0, dnd.levelAdjustment ?? 0);

    // Exact L20 multiclass chassis verification
    expect(chassis.totalHD).toBe(TRIEL_EXPECTED_HD);
    expect(chassis.totalBab).toBe(TRIEL_EXPECTED_BAB);
    expect(chassis.baseSaves.fort).toBe(TRIEL_EXPECTED_FORT);
    expect(chassis.baseSaves.ref).toBe(TRIEL_EXPECTED_REF);
    expect(chassis.baseSaves.will).toBe(TRIEL_EXPECTED_WILL);
    const sys = getDnD35SystemContent(state.campaign)!;
    expect(dnd.scalingPools?.['turn_undead_effective_level']).toBe(TRIEL_EXPECTED_TURNING_LVL);
    expect(computeActorInitiatorLevel(dnd, sys, 'crusader')).toBe(10);

    // Practiced Spellcaster (Cleric) brings CL 17 -> Effective CL 20 (capped at 20 HD)
    const dag = evaluateDnD35eEntityDAG(state, trielId)!;
    const baseClericCl = dnd.spellbooksByClass?.['cleric']?.effectiveCasterLevel ?? 0;
    expect(baseClericCl).toBe(17);
    const effCl = resolveSpellEffectiveCasterLevel(sys.spells['recitation']!, baseClericCl, dag.statModifiers ?? [], {
      casterSelfTags: dag.selfTags,
      actorTotalHd: chassis.totalHD,
      castingClassId: 'cleric'
    });
    expect(effCl).toBe(TRIEL_EXPECTED_CL);

    // Dual Turning Pools (Destroy Undead + Turn Undead) with 2x Nightsticks non-stacking (+4, NOT +8!)
    const pools = getComponent(state, trielId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(pools.pools['destroy_undead']?.max).toBe(TRIEL_EXPECTED_TURNING_MAX);
    expect(pools.pools['turn_undead']?.max).toBe(TRIEL_EXPECTED_TURNING_MAX);

    // Real gear & feats active on live DAG
    expect(dag.selfTags).toContain('crystal:call_30ft');
    expect(dnd.feats).toContain('law_devotion');
    expect(dnd.feats).toContain('parrying_shield');
    expect(dnd.feats).toContain('diehard');
    expect(dnd.feats).toContain('enduring_life');
    expect(dnd.feats).toContain('holy_warrior');
    expect(dnd.feats).toContain('extra_granted_maneuver');
    expect(dnd.feats).toContain('dragon_cohort');
    expect(dnd.learnedSkillTricks).toContain('collector_of_stories');
    // Exact RAW unbuffed AC: 10 base + 11 Full Plate (+3) + 5 Heavy Steel Shield (+3) + 1 Dex = 27
    expect(dag.dagResult.acBreakdown.fullAC).toBe(27);
    // Parrying Shield adds shield AC bonus to Touch AC
    expect(dag.dagResult.touchAcResolution.activeModifiers.some((m) => m.bonusType === 'shield')).toBe(true);
    // 4 iterative attacks (+17/+12/+7/+2) with Keen Longsword +3
    expect(dag.attackRoutine.strikes.length).toBeGreaterThanOrEqual(4);

    // DMM Persist live cast (spends 7 turning uses: 1 base + 6 Persistent bump -> 24-hour 14400-turn duration)
    state = runActorTurnStart(state, trielId);
    const prepRec = prepareSpellInBook(state, trielId, 'cleric', 'recitation', 4);
    state = prepRec.state;
    const preTurnFuel =
      (pools.pools['destroy_undead']?.current ?? 0) + (pools.pools['turn_undead']?.current ?? 0);
    const dmmCast = executeDnD35eSpellCast(
      state,
      trielId,
      { x: CHAMBER_ORIGIN_X, y: CHAMBER_ORIGIN_Y },
      {
        classId: 'cleric',
        spellId: 'recitation',
        spellLevel: 4,
        divineMetamagicSubstitutions: [{ featId: 'divine_metamagic', targetMetamagicFeatId: 'persistent_spell' }]
      }
    );
    expect(dmmCast.success).toBe(true);
    state = dmmCast.state;
    const postPools = getComponent(state, trielId, ComponentType.ResourcePool) as ResourcePoolComponent;
    const postTurnFuel =
      (postPools.pools['destroy_undead']?.current ?? 0) + (postPools.pools['turn_undead']?.current ?? 0);
    expect(preTurnFuel - postTurnFuel).toBe(7);
    const statusesAfterDmm = getComponent(state, trielId, ComponentType.StatusEffects) as StatusEffectsComponent;
    const persistedRec = statusesAfterDmm.activeEffects.find((e) => e.effectId === 'spell:recitation');
    expect(persistedRec?.duration).toBeGreaterThanOrEqual(14400);

    // Metamagic Rod of Extend (Lesser) doubles duration of 3rd-level spell without bumping slot level
    state = runActorTurnStart(state, trielId);
    state = prepareSpellInBook(state, trielId, 'cleric', 'mass_lesser_vigor', 3).state;
    const rodCast = executeDnD35eSpellCast(
      state,
      trielId,
      { x: CHAMBER_ORIGIN_X, y: CHAMBER_ORIGIN_Y },
      {
        classId: 'cleric',
        spellId: 'mass_lesser_vigor',
        spellLevel: 3,
        metamagicRodEntityId: extendRodId
      }
    );
    expect(rodCast.success).toBe(true);
    state = rodCast.state;
    const vigEff = (getComponent(state, trielId, ComponentType.StatusEffects) as StatusEffectsComponent).activeEffects.find(
      (e) => e.effectId === 'spell:mass_lesser_vigor'
    );
    // Base Mass Lesser Vigor caps at 25 rounds -> Extended via Lesser Rod = 50 rounds!
    expect(vigEff?.duration).toBe(50);

    // Crusader Tactical Deck (Extra Granted Maneuver -> 3 granted initially), Steely Resolve 5 + Furious Counterstrike + Martial Spirit
    const deck = getComponent(state, trielId, ComponentType.TacticalDeck) as TacticalDeckComponent;
    expect(deck.decks['crusader_maneuvers']?.grantedIds.length).toBeGreaterThanOrEqual(3);

    const foe = spawnLivingAndUndeadFoes(state, {
      livingPos: { x: CHAMBER_ORIGIN_X + 1, y: CHAMBER_ORIGIN_Y },
      undeadPos: { x: CHAMBER_ORIGIN_X + 2, y: CHAMBER_ORIGIN_Y }
    });
    state = foe.state;

    // Damage Triel -> Steely Resolve 5 buffers 5 damage into DelayedDamageBuffer, activating Furious Counterstrike (+1/+1)
    const preTrielHp = (getComponent(state, trielId, ComponentType.Fighter) as FighterComponent).hp;
    state = addComponent(state, trielId, {
      type: ComponentType.Damage,
      instances: [{ amount: 12, tags: ['slashing', 'physical'] }]
    });
    state = processDnD35eDamage(state);
    const buf = getComponent(state, trielId, ComponentType.DelayedDamageBuffer) as DelayedDamageBufferComponent;
    expect(buf.pendingDrainAmount + buf.deferredNextTurnAmount).toBe(5);
    expect((getComponent(state, trielId, ComponentType.Fighter) as FighterComponent).hp).toBe(preTrielHp - 7);
    const dagFurious = evaluateDnD35eEntityDAG(state, trielId)!;
    expect(
      dagFurious.statModifiers?.some((m) => m.sourceId.includes('furious_counterstrike') && m.value >= 1)
    ).toBe(true);

    // Initiate a granted Crusader strike (e.g. Mountain Hammer / Revitalizing Strike / Divine Surge) + turn-end buffer drain
    state = runActorTurnStart(state, trielId);
    const refreshedDeck = getComponent(state, trielId, ComponentType.TacticalDeck) as TacticalDeckComponent;
    const grantedStrike =
      refreshedDeck.decks['crusader_maneuvers']!.grantedIds.find(
        (id) => sys.maneuvers?.[id]?.maneuverType === 'strike'
      ) ?? refreshedDeck.decks['crusader_maneuvers']!.grantedIds[0]!;
    const initRes = executeDnD35eManeuverInitiation(state, trielId, grantedStrike, foe.livingFoeId, {
      forcedAttackRoll: 18
    });
    expect(initRes.success).toBe(true);
    state = processDnD35eDamage(initRes.state);
    expect((getComponent(state, foe.livingFoeId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(300);

    // Collector of Stories skill trick activation
    const trickRes = executeDnD35eResourcePoolAbility(state, trielId, 'skill_trick:collector_of_stories');
    expect(trickRes.success).toBe(true);
    state = runActorTurnEnd(trickRes.state, trielId);
    const bufStaged = getComponent(state, trielId, ComponentType.DelayedDamageBuffer) as DelayedDamageBufferComponent;
    expect(bufStaged.pendingDrainAmount).toBe(5);
    expect(bufStaged.deferredNextTurnAmount).toBe(0);
    state = runActorTurnStart(state, trielId);
    state = runActorTurnEnd(state, trielId);
    const bufDrained = getComponent(state, trielId, ComponentType.DelayedDamageBuffer) as DelayedDamageBufferComponent;
    expect(bufDrained.pendingDrainAmount).toBe(0);
    expect(bufDrained.deferredNextTurnAmount).toBe(0);
  }, 20000);

  test('2. Remi (Celestial Raven Harrier) & Myn (RAW-Legal Dragon Cohort ECL 21 -> ACL 18): Vows, Incarnum, Blink Shirt, Breath, PLAs & Lliira Retry', () => {
    const startState = buildGameState(baseCampaign);
    const built = buildTrielFitheabenL20(startState);
    let state = built.state;
    const { trielId, remiId } = built;

    // --- Part A: Remi (Celestial Raven Harrier) ---
    const trielFighter = getComponent(state, trielId, ComponentType.Fighter) as FighterComponent;
    const remiFighter = getComponent(state, remiId, ComponentType.Fighter) as FighterComponent;
    const remiDnd = getDnD35EntityData(state, remiId);
    expect(remiFighter.maxHp).toBe(Math.floor(trielFighter.maxHp / 2));
    expect(remiDnd.spellResistance).toBeGreaterThanOrEqual(20);
    expect(remiDnd.energyResistance?.['acid']).toBeGreaterThanOrEqual(10);
    expect(remiDnd.energyResistance?.['cold']).toBeGreaterThanOrEqual(10);
    expect(remiDnd.energyResistance?.['electricity']).toBeGreaterThanOrEqual(10);
    const remiDag = evaluateDnD35eEntityDAG(state, remiId)!;
    // Inherits Triel's base saves (+19 / +6 / +17)
    expect(remiDag.dagResult.saves.fort).toBeGreaterThanOrEqual(TRIEL_EXPECTED_FORT);
    expect(remiDag.dagResult.saves.will).toBeGreaterThanOrEqual(TRIEL_EXPECTED_WILL);

    // Remi Swift-action Harry (-2 AC) + Baffle turn-start evaluation
    const foes = spawnLivingAndUndeadFoes(state, {
      livingPos: { x: CHAMBER_ORIGIN_X + 2, y: CHAMBER_ORIGIN_Y },
      undeadPos: { x: CHAMBER_ORIGIN_X + 3, y: CHAMBER_ORIGIN_Y }
    });
    state = foes.state;
    state = runActorTurnStart(state, trielId);
    const harryRes = executeHarrierHarryCommand(state, trielId, foes.livingFoeId, { forcedWillRoll: 1 });
    expect(harryRes.success).toBe(true);
    state = harryRes.state;
    const foeStatuses = getComponent(state, foes.livingFoeId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(foeStatuses.activeEffects.some((e) => e.effectId === HARRIED_STATUS_ID)).toBe(true);
    state = evaluateHarrierBaffleOnTurnStart(state, foes.livingFoeId);

    // --- Part B: Myn (RAW-Legal Iron Dragon Cohort via Dragon Cohort -3 ECL) ---
    const mynBuilt = buildAndBindMynCohort(state, trielId, CHAMBER_ORIGIN_X, CHAMBER_ORIGIN_Y + 1);
    state = mynBuilt.state;
    const { mynId } = mynBuilt;

    const mynDnd = getDnD35EntityData(state, mynId);
    const mynChassis = aggregateProgressionChassis(mynDnd.tracks, 0, mynDnd.levelAdjustment ?? 0);
    expect(mynChassis.totalHD).toBe(MYN_EXPECTED_HD);
    expect(mynChassis.ecl).toBe(MYN_EXPECTED_ECL);
    expect(mynChassis.totalBab).toBe(MYN_EXPECTED_BAB);
    expect(mynDnd.powerResistance).toBe(MYN_EXPECTED_PR);
    expect(mynDnd.alignment).toBe('LG');
    expect(mynDnd.feats).toContain('vow_of_poverty');
    expect(mynDnd.feats).toContain('intuitive_attack');
    expect(mynDnd.feats).toContain('improved_multiattack');
    expect(mynDnd.feats).toContain('touch_of_golden_ice');
    expect(mynDnd.feats).toContain('entangling_exhalation');
    expect(mynDnd.feats).toContain('lliiras_blessing');

    const mynDag = evaluateDnD35eEntityDAG(state, mynId)!;
    // VoP Exalted AC + Monk WIS + Natural Armor + Deflection + Incarnate Avatar (+2 insight)
    expect(mynDag.dagResult.acBreakdown.fullAC).toBeGreaterThanOrEqual(35);
    expect(mynDag.attackRoutine.strikes.filter((s) => s.label.includes('Girallon')).length).toBe(2);

    // Myn Blink Shirt teleportation (10 ft base)
    state = runActorTurnStart(state, mynId);
    const blinkRes = executeSoulmeldTeleport(state, mynId, 'blink_shirt', CHAMBER_ORIGIN_X + 1, CHAMBER_ORIGIN_Y + 1);
    expect(blinkRes.success).toBe(true);
    state = blinkRes.state;
    const mynPos = getComponent(state, mynId, ComponentType.Position) as PositionComponent;
    expect(mynPos.x).toBe(CHAMBER_ORIGIN_X + 1);
    expect(mynPos.y).toBe(CHAMBER_ORIGIN_Y + 1);

    // Myn Entangling Exhalation + Cone of Superheated Sparks breath weapon on living foe
    state = runActorTurnStart(state, mynId);
    state = executeDnD35eResourcePoolAbility(state, mynId, 'entangling_exhalation').state;
    const breathRes = executeDnD35eResourcePoolAbility(state, mynId, 'breath_weapon:cone_of_superheated_sparks', {
      targetEntityId: foes.livingFoeId,
      forcedSaveRoll: 1,
      forcedRechargeRoll: 2
    });
    expect(breathRes.success).toBe(true);
    state = breathRes.state;
    expect(getDnD35EntityData(state, foes.livingFoeId).conditions).toContain('entangled');

    // Myn Phrenic PLA (Mind Thrust, Manifester Level = 14 HD)
    state = runActorTurnStart(state, mynId);
    const foeHpBeforePla = (getComponent(state, foes.livingFoeId, ComponentType.Fighter) as FighterComponent).hp;
    const plaRes = executePsionicPower(
      state,
      mynId,
      { x: CHAMBER_ORIGIN_X + 2, y: CHAMBER_ORIGIN_Y },
      {
        powerId: 'mind_thrust',
        isPsiLikeAbility: true,
        forcedSaveRoll: 1
      }
    );
    expect(plaRes.success).toBe(true);
    state = processDnD35eDamage(plaRes.state);
    expect((getComponent(state, foes.livingFoeId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(
      foeHpBeforePla
    );

    // Myn Lliira's Blessing live-DAG next-round save retry
    const mynSaveDag = evaluateDnD35eEntityDAG(state, mynId, { effectTags: ['effect:paralysis'] })!;
    const failSave = resolveActorSavingThrow({
      state,
      entityId: mynId,
      saveType: 'will',
      saveModifier: mynSaveDag.dagResult.saves.will,
      dc: 25,
      forcedNaturalRoll: 1,
      effectId: 'paralyzed',
      effectTags: ['effect:paralysis']
    });
    expect(failSave.success).toBe(false);
    state = applyStatusEffect(failSave.state, mynId, 'paralyzed', 3, foes.undeadFoeId);
    expect(getDnD35EntityData(state, mynId).pendingSaveRetry?.effectId).toBe('paralyzed');
    state = runActorTurnStart(state, mynId);
    expect(getDnD35EntityData(state, mynId).pendingSaveRetry).toBeUndefined();
    expect(state.messages.some((m) => m.text.includes("Lliira's Blessing"))).toBe(true);
  }, 20000);

  test('3. Triel L20 Full Track 6 Spell Suite (6.1 Triadspell/Holy Star/Protective Interposition/Visions, 6.2 Brilliant Aura/Sacred Item, 6.3 Group Buffs/Dragon Breath, 6.4 Divine Insight/Valiant Steed/Ice Slick/Irians Light)', () => {
    const startState = buildGameState(baseCampaign);
    const built = buildTrielFitheabenL20(startState);
    let state = built.state;
    const { trielId } = built;

    // Spawn same-deity ally + living armored foe + undead foe inside open chamber
    const allyShell = spawnLiveActorShell(state, {
      name: 'Paladin Ally',
      factionId: 'player',
      x: CHAMBER_ORIGIN_X,
      y: CHAMBER_ORIGIN_Y + 1
    });
    state = applyCharacterCreationToPlayer(allyShell.state, allyShell.entityId, {
      characterName: 'Paladin Ally',
      raceId: 'human',
      alignment: 'LG',
      classId: 'paladin',
      deityId: TRIEL_DEITY_ID,
      abilityMethod: 'point_buy',
      pointBuyBudget: 28,
      baseAbilityScores: { str: 16, dex: 10, con: 14, int: 10, wis: 12, cha: 14 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      selectedFeats: ['power_attack', 'toughness'],
      skillRanks: { diplomacy: 4, concentration: 4 },
      knownSpells: [],
      equipmentPackageId: 'custom',
      equipmentMode: 'custom',
      customEquipmentItems: []
    });
    const allyId = allyShell.entityId;

    const foes = spawnLivingAndUndeadFoes(state, {
      livingPos: { x: CHAMBER_ORIGIN_X + 1, y: CHAMBER_ORIGIN_Y },
      undeadPos: { x: CHAMBER_ORIGIN_X + 2, y: CHAMBER_ORIGIN_Y }
    });
    state = foes.state;

    // --- Track 6.1: Triadspell (multiplies prepared 3rd-level spell to 3 casts) ---
    const targetSlot = prepareSpellInBook(state, trielId, 'cleric', 'mass_lesser_vigor', 3);
    state = targetSlot.state;
    state = prepareSpellInBook(state, trielId, 'cleric', 'triadspell', 5).state;
    state = runActorTurnStart(state, trielId);
    const triadRes = executeDnD35eSpellCast(
      state,
      trielId,
      { x: CHAMBER_ORIGIN_X, y: CHAMBER_ORIGIN_Y },
      {
        classId: 'cleric',
        spellId: 'triadspell',
        spellLevel: 5,
        subTarget: { kind: 'prepared_slot', classId: 'cleric', slotIndex: targetSlot.slotIndex }
      }
    );
    expect(triadRes.success).toBe(true);
    state = triadRes.state;
    const multipliedSlot = getDnD35EntityData(state, trielId).spellbooksByClass?.['cleric']?.preparedSlots?.find(
      (s) => s.slotIndex === targetSlot.slotIndex
    );
    expect(multipliedSlot?.remainingCasts).toBe(3);

    // --- Track 6.1: Holy Star (modal cover -> turning -> fire_bolt) ---
    state = runActorTurnStart(state, trielId);
    state = prepareSpellInBook(state, trielId, 'cleric', 'holy_star', 7).state;
    const starCast = executeDnD35eSpellCast(
      state,
      trielId,
      { x: CHAMBER_ORIGIN_X, y: CHAMBER_ORIGIN_Y },
      { classId: 'cleric', spellId: 'holy_star', spellLevel: 7 }
    );
    expect(starCast.success).toBe(true);
    state = starCast.state;
    const coverDag = evaluateDnD35eEntityDAG(state, trielId)!;
    expect(coverDag.statModifiers?.some((m) => m.sourceId.includes('holy_star_cover_ac') && m.value === 6)).toBe(true);
    state = toggleConsoleStanceGroup(state, trielId, 'holy_star_mode', 'turning');
    const turnDag = evaluateDnD35eEntityDAG(state, trielId)!;
    expect(turnDag.ruleOverrides?.some((r) => r.ruleKey === 'reflects_targeted_spells')).toBe(true);

    // --- Track 6.1: Protective Interposition (swaps positions with ally) ---
    state = runActorTurnStart(state, trielId);
    state = prepareSpellInBook(state, trielId, 'cleric', 'protective_interposition', 1).state;
    const swapRes = executeDnD35eSpellCast(
      state,
      trielId,
      { x: CHAMBER_ORIGIN_X, y: CHAMBER_ORIGIN_Y + 1 },
      { classId: 'cleric', spellId: 'protective_interposition', spellLevel: 1 }
    );
    expect(swapRes.success).toBe(true);
    state = swapRes.state;
    expect((getComponent(state, trielId, ComponentType.Position) as PositionComponent).y).toBe(CHAMBER_ORIGIN_Y + 1);
    expect((getComponent(state, allyId, ComponentType.Position) as PositionComponent).y).toBe(CHAMBER_ORIGIN_Y);
    // Swap back for melee tests
    state = addComponent(state, trielId, { type: ComponentType.Position, x: CHAMBER_ORIGIN_X, y: CHAMBER_ORIGIN_Y, z: 0 });
    state = addComponent(state, allyId, { type: ComponentType.Position, x: CHAMBER_ORIGIN_X, y: CHAMBER_ORIGIN_Y + 1, z: 0 });

    // --- Track 6.2: Brilliant Aura (living armored foe loses armor+shield AC; undead foe is skipped harmlessly) ---
    state = runActorTurnStart(state, trielId);
    state = prepareSpellInBook(state, trielId, 'cleric', 'brilliant_aura', 8).state;
    const baCast = executeDnD35eSpellCast(
      state,
      trielId,
      { x: CHAMBER_ORIGIN_X, y: CHAMBER_ORIGIN_Y },
      { classId: 'cleric', spellId: 'brilliant_aura', spellLevel: 8 }
    );
    expect(baCast.success).toBe(true);
    state = baCast.state;
    expect(evaluateDnD35eEntityDAG(state, trielId)!.selfTags).toContain('weapon_bypass:brilliant_energy');

    const undeadHpBeforeBa = (getComponent(state, foes.undeadFoeId, ComponentType.Fighter) as FighterComponent).hp;
    state = addComponent(state, foes.undeadFoeId, {
      type: ComponentType.Position,
      x: CHAMBER_ORIGIN_X - 1,
      y: CHAMBER_ORIGIN_Y,
      z: 0
    });
    const atkUndead = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: trielId, defenderId: foes.undeadFoeId },
      { forcedAttackRoll: 19, skipActionBudgetCheck: true }
    );
    expect(atkUndead.success).toBe(true);
    state = processDnD35eDamage(atkUndead.state);
    expect((getComponent(state, foes.undeadFoeId, ComponentType.Fighter) as FighterComponent).hp).toBe(undeadHpBeforeBa);

    // --- Track 6.3: Righteous Wrath of the Faithful, Sublime Revelry, Mass Resist Energy, Dragon Breath ---
    state = runActorTurnStart(state, trielId);
    state = prepareSpellInBook(state, trielId, 'cleric', 'righteous_wrath_of_the_faithful', 5).state;
    const rwfRes = executeDnD35eSpellCast(
      state,
      trielId,
      { x: CHAMBER_ORIGIN_X, y: CHAMBER_ORIGIN_Y },
      { classId: 'cleric', spellId: 'righteous_wrath_of_the_faithful', spellLevel: 5 }
    );
    expect(rwfRes.success).toBe(true);
    state = rwfRes.state;
    expect(
      evaluateDnD35eEntityDAG(state, trielId)!.statModifiers?.some(
        (m) => m.targetStat === 'extra_full_bab_attacks' && m.bonusType === 'haste'
      )
    ).toBe(true);

    state = runActorTurnStart(state, trielId);
    state = prepareSpellInBook(state, trielId, 'cleric', 'sublime_revelry', 6).state;
    const revRes = executeDnD35eSpellCast(
      state,
      trielId,
      { x: CHAMBER_ORIGIN_X, y: CHAMBER_ORIGIN_Y },
      { classId: 'cleric', spellId: 'sublime_revelry', spellLevel: 6 }
    );
    expect(revRes.success).toBe(true);
    state = revRes.state;
    const revDag = evaluateDnD35eEntityDAG(state, trielId)!;
    expect(revDag.dndData.immunities).toContain('mind_affecting');
    expect(revDag.ruleOverrides?.some((r) => r.ruleKey === 'halves_weapon_damage')).toBe(true);

    state = runActorTurnStart(state, trielId);
    state = prepareSpellInBook(state, trielId, 'cleric', 'mass_resist_energy', 3).state;
    const mreRes = executeDnD35eSpellCast(
      state,
      trielId,
      { x: CHAMBER_ORIGIN_X, y: CHAMBER_ORIGIN_Y },
      {
        classId: 'cleric',
        spellId: 'mass_resist_energy',
        spellLevel: 3,
        subTarget: { kind: 'energy_type', element: 'fire' }
      }
    );
    expect(mreRes.success).toBe(true);
    state = mreRes.state;
    expect(evaluateDnD35eEntityDAG(state, trielId)!.dndData.energyResistance?.['fire']).toBe(30);

    state = runActorTurnStart(state, trielId);
    state = prepareSpellInBook(state, trielId, 'cleric', 'dragon_breath', 5).state;
    const dbRes = executeDnD35eSpellCast(
      state,
      trielId,
      { x: CHAMBER_ORIGIN_X, y: CHAMBER_ORIGIN_Y },
      {
        classId: 'cleric',
        spellId: 'dragon_breath',
        spellLevel: 5,
        subTarget: { kind: 'breath_mode', modeId: 'dragon_breath_red' }
      }
    );
    expect(dbRes.success).toBe(true);
    state = dbRes.state;
    const trielQc = buildDnD35eQuickcastModel(state, trielId, { activeModifierIds: [], collapsedClassIds: [] });
    expect(trielQc.breath?.modes.some((m) => m.modeId === 'dragon_breath_red')).toBe(true);
    state = runActorTurnStart(state, trielId);
    const foeHpPreBreath = (getComponent(state, foes.livingFoeId, ComponentType.Fighter) as FighterComponent).hp;
    const breathFireRes = executeDnD35eResourcePoolAbility(state, trielId, 'breath_weapon:dragon_breath_red', {
      targetEntityId: foes.livingFoeId,
      forcedSaveRoll: 1,
      forcedRechargeRoll: 2
    });
    expect(breathFireRes.success).toBe(true);
    state = processDnD35eDamage(breathFireRes.state);
    expect((getComponent(state, foes.livingFoeId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(
      foeHpPreBreath
    );

    // --- Track 6.4: Divine Insight (+15 cap discharge), Valiant Steed (Pegasus summon), Ice Slick (slippery field), Irian's Light ---
    state = runActorTurnStart(state, trielId);
    state = prepareSpellInBook(state, trielId, 'cleric', 'divine_insight', 2).state;
    const diCast = executeDnD35eSpellCast(
      state,
      trielId,
      { x: CHAMBER_ORIGIN_X, y: CHAMBER_ORIGIN_Y },
      { classId: 'cleric', spellId: 'divine_insight', spellLevel: 2 }
    );
    expect(diCast.success).toBe(true);
    state = diCast.state;
    state = addComponent(state, trielId, {
      type: ComponentType.TacticalDoctrine,
      reactionPolicies: {
        'status:divine_insight': {
          enabled: true,
          trigger: 'on_skill_check',
          mode: 'pre_arm_next_roll',
          preArmed: true
        }
      }
    } as TacticalDoctrineComponent);
    const diSkill = resolveActorSkillCheckWithReactions(state, trielId, 'diplomacy', 20, 'roll', undefined, 5);
    expect(diSkill.dischargedEffectIds).toEqual(['spell:divine_insight']);
    expect(diSkill.check.success).toBe(true);
    state = diSkill.state;

    state = runActorTurnStart(state, trielId);
    state = prepareSpellInBook(state, trielId, 'cleric', 'valiant_steed', 6).state;
    const steedRes = executeDnD35eSpellCast(
      state,
      trielId,
      { x: CHAMBER_ORIGIN_X + 2, y: CHAMBER_ORIGIN_Y + 2 },
      {
        classId: 'cleric',
        spellId: 'valiant_steed',
        spellLevel: 6,
        subTarget: { kind: 'spell_choice', spellId: 'pegasus', classId: 'cleric', spellLevel: 6 }
      }
    );
    expect(steedRes.success).toBe(true);
    state = steedRes.state;
    expect(state.entities.some((eid) => getDnD35EntityData(state, eid).raceId === 'pegasus')).toBe(true);

    state = runActorTurnStart(state, trielId);
    state = prepareSpellInBook(state, trielId, 'cleric', 'ice_slick', 1).state;
    const slickRes = executeDnD35eSpellCast(
      state,
      trielId,
      { x: CHAMBER_ORIGIN_X + 3, y: CHAMBER_ORIGIN_Y + 2 },
      { classId: 'cleric', spellId: 'ice_slick', spellLevel: 1 }
    );
    expect(slickRes.success).toBe(true);
    state = slickRes.state;
    const slickField = state.entities
      .map((eid) => getComponent(state, eid, ComponentType.Field) as FieldComponent | undefined)
      .find((f) => f?.slipperyBalanceDc === 10);
    expect(slickField).toBeDefined();
    const slipStep = resolveSlipperyFloorStepHazard(
      state,
      foes.livingFoeId,
      CHAMBER_ORIGIN_X + 3,
      CHAMBER_ORIGIN_Y + 2,
      1
    );
    expect(slipStep.triggered).toBe(true);
    expect(slipStep.fellProne).toBe(true);

    state = runActorTurnStart(state, trielId);
    const injuredAllyF = getComponent(state, allyId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, allyId, { ...injuredAllyF, hp: Math.max(1, injuredAllyF.maxHp - 10) });
    state = prepareSpellInBook(state, trielId, 'cleric', 'irians_light', 2).state;
    const irianRes = executeDnD35eSpellCast(
      state,
      trielId,
      { x: CHAMBER_ORIGIN_X, y: CHAMBER_ORIGIN_Y + 1 },
      { classId: 'cleric', spellId: 'irians_light', spellLevel: 2 }
    );
    expect(irianRes.success).toBe(true);
    expect((getComponent(irianRes.state, allyId, ComponentType.Fighter) as FighterComponent).hp).toBeGreaterThan(
      Math.max(1, injuredAllyF.maxHp - 10)
    );
  }, 20000);

  test('4. Dual-Mode Reactive Interrupts (TB Fortunate Fate + RTwP Delay Death Auto-Pause Prompt + Diehard) & Full UI SSR (Quickcast, Modal, Sheet, Companions)', () => {
    // --- Part A: Turn-Based Fortunate Fate auto-interception (CL 20 -> heals 150 HP cap, cures conditions) ---
    const tbBuilt = buildTrielFitheabenL20(buildGameState(baseCampaign), EngineMode.TurnBased);
    let tbState = tbBuilt.state;
    const { trielId: tbTrielId } = tbBuilt;

    tbState = runActorTurnStart(tbState, tbTrielId);
    tbState = prepareSpellInBook(tbState, tbTrielId, 'cleric', 'fortunate_fate', 7).state;
    const ffCast = executeDnD35eSpellCast(
      tbState,
      tbTrielId,
      { x: CHAMBER_ORIGIN_X, y: CHAMBER_ORIGIN_Y },
      { classId: 'cleric', spellId: 'fortunate_fate', spellLevel: 7 }
    );
    expect(ffCast.success).toBe(true);
    tbState = ffCast.state;

    const preTbF = getComponent(tbState, tbTrielId, ComponentType.Fighter) as FighterComponent;
    tbState = addComponent(tbState, tbTrielId, { ...preTbF, hp: 10 });
    const preTbDnd = getDnD35EntityData(tbState, tbTrielId);
    tbState = setDnD35EntityData(tbState, tbTrielId, { ...preTbDnd, conditions: ['blinded', 'exhausted'] });
    tbState = addComponent(tbState, tbTrielId, {
      type: ComponentType.Damage,
      instances: [{ amount: 40, tags: ['bludgeoning', 'physical'] }]
    });
    tbState = processDnD35eDamage(tbState);

    expect(getComponent(tbState, tbTrielId, ComponentType.Death)).toBeUndefined();
    expect((getComponent(tbState, tbTrielId, ComponentType.Fighter) as FighterComponent).hp).toBeGreaterThan(100);
    expect(getDnD35EntityData(tbState, tbTrielId).conditions).not.toContain('blinded');

    // --- Part B: RTwP Delay Death auto_pause_prompt + Diehard + Full UI SSR ---
    const rtwpBuilt = buildTrielFitheabenL20(buildGameState(baseCampaign), EngineMode.RTwP);
    let rtwpState = rtwpBuilt.state;
    const { trielId: rtwpTrielId } = rtwpBuilt;

    // Bind Myn to RTwP Triel so CompanionsTab renders BOTH Remi & Myn!
    const mynOnRtwp = buildAndBindMynCohort(rtwpState, rtwpTrielId, CHAMBER_ORIGIN_X, CHAMBER_ORIGIN_Y + 1);
    rtwpState = mynOnRtwp.state;

    rtwpState = prepareSpellInBook(rtwpState, rtwpTrielId, 'cleric', 'delay_death', 4).state;
    rtwpState = addComponent(rtwpState, rtwpTrielId, {
      type: ComponentType.TacticalDoctrine,
      reactionPolicies: {
        'spell:delay_death': {
          enabled: true,
          trigger: 'on_lethal_hp_threshold',
          mode: 'auto_pause_prompt'
        }
      }
    } as TacticalDoctrineComponent);

    // SSR 1: Sheet Attacks column shows Triel's Dual-Mode Reaction policy & attacks
    const evalTriel = evaluateDnD35eEntityDAG(rtwpState, rtwpTrielId);
    const sheetModel = new DnD35UIAdapter().getCharacterSheetData({ state: rtwpState, entityId: rtwpTrielId });
    const attacksHtml = renderToString(
      h(DnD35eSheetAttacksCol, { state: rtwpState, playerId: rtwpTrielId, evalResult: evalTriel, sheetModel })
    );
    expect(attacksHtml).toContain('Delay Death');
    expect(attacksHtml).toContain('Mode: Prompt');

    // SSR 2: Sheet Companions tab shows BOTH Remi (Raven Harrier) AND Myn (Dragon Cohort ACL 18)
    const companionsHtml = renderToString(
      h(DnD35eSheetCompanionsTab, { state: rtwpState, playerId: rtwpTrielId })
    );
    expect(companionsHtml).toContain('Remi');
    expect(companionsHtml).toContain('Myn');
    expect(companionsHtml).toContain('Cohort ACL 18 (Dragon Cohort)');

    // SSR 3: Quickcast Overlay renders Triel's L20 spells & maneuvers
    const quickcastHtml = renderToString(h(DnD35eQuickcastOverlay, { state: rtwpState }));
    expect(quickcastHtml).toContain('Delay Death');

    // Trigger lethal hit in RTwP -> auto-pauses & raises PendingReactionPrompt
    const preRtwpF = getComponent(rtwpState, rtwpTrielId, ComponentType.Fighter) as FighterComponent;
    rtwpState = addComponent(rtwpState, rtwpTrielId, { ...preRtwpF, hp: 5 });
    // Clear Steely Resolve buffer capacity influence by dealing 35 damage (leaves -25 HP even after 5 buffer!)
    rtwpState = addComponent(rtwpState, rtwpTrielId, {
      type: ComponentType.Damage,
      instances: [{ amount: 35, tags: ['slashing', 'physical'] }]
    });
    const promptedState = processDnD35eDamage(rtwpState);
    expect(promptedState.rtwpState.paused).toBe(true);
    expect(promptedState.pendingReactionPrompt?.deferredContext.kind).toBe('lethal_damage');
    expect(getComponent(promptedState, rtwpTrielId, ComponentType.Death)).toBeUndefined();

    // SSR 4: PendingReactionPromptModal renders the interrupt prompt cleanly
    uiStore.reset();
    uiStore.syncFromPresenter(promptedState, false, new Set([PresentationDomain.Modals]));
    const modalHtml = renderToString(h(PendingReactionPromptModal, {}));
    expect(modalHtml).toContain('Lethal Damage Opportunity');
    expect(modalHtml).toContain('Cast Delay Death');

    // Branch 1: Decline commits Death
    const declined = dnd35eRulesetContract.resolvePendingReactionPrompt!(promptedState, 'decline');
    expect(declined.pendingReactionPrompt).toBeUndefined();
    expect(getComponent(declined, rtwpTrielId, ComponentType.Death)).toBeDefined();

    // Branch 2: Accept casts Delay Death -> Triel survives below -10 HP (and stays conscious via Diehard), then dies on expiry!
    const ddOptId = promptedState.pendingReactionPrompt!.options[0]!.optionId;
    const accepted = dnd35eRulesetContract.resolvePendingReactionPrompt!(promptedState, ddOptId);
    expect(accepted.pendingReactionPrompt).toBeUndefined();
    expect(getComponent(accepted, rtwpTrielId, ComponentType.Death)).toBeUndefined();
    expect((getComponent(accepted, rtwpTrielId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThanOrEqual(-10);

    const ddStatus = (getComponent(accepted, rtwpTrielId, ComponentType.StatusEffects) as StatusEffectsComponent).activeEffects.find(
      (e) => e.effectId === 'spell:delay_death'
    )!;
    expect(ddStatus).toBeDefined();
    // Simulate Delay Death expiring while HP is still <= -10 -> vitality re-check commits Death
    const withoutDd = addComponent(accepted, rtwpTrielId, {
      type: ComponentType.StatusEffects,
      activeEffects: (
        getComponent(accepted, rtwpTrielId, ComponentType.StatusEffects) as StatusEffectsComponent
      ).activeEffects.filter((e) => e.effectId !== 'spell:delay_death')
    });
    const expiredState = onDnD35eStatusEffectExpired(withoutDd, rtwpTrielId, ddStatus);
    expect(getComponent(expiredState, rtwpTrielId, ComponentType.Death)).toBeDefined();
  }, 20000);
});
