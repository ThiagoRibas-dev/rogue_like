/**
 * @file Authentic live-pipeline integration tests for Milestone 242 — True Dragon Races Parity.
 * Exercises RAW SRD 10-Dragon parity, resolveActiveProgressionTier SPOC, innate Sorcerer casting +
 * resolveWeightedSpellLoadout deterministic NPC spell selection, Frightful Presence (Ex),
 * all 5 Metallic secondary breaths + Tier 1 forced_flee source-threat tracking, Wyvern improved_grab,
 * Purple Dragon Hide size-penalty bypass, 7 new combat SLA spells, and save/load round-trips.
 */

import { describe, expect, it } from 'bun:test';
import { addComponent, createEntity, getComponent, removeEntity } from '../../src/core/ecs/ecs_core.ts';
import { updateSpatialIndex } from '../../src/core/ecs/ecs_spatial.ts';
import { initRNG } from '../../src/core/rng.ts';
import { deserializeGameState, serializeGameState } from '../../src/core/save.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { onDnD35eEntitySpawned } from '../../src/rulesets/dnd35e/cartridge/dnd35e_spawn_hydrator.ts';
import type { CharacterCreationDraft } from '../../src/rulesets/dnd35e/character_builder.ts';
import { executeDragonBreathWeaponMode } from '../../src/rulesets/dnd35e/combat/breath_weapon_resolver.ts';
import { resolveNaturalWeaponOnHitRiders } from '../../src/rulesets/dnd35e/combat/combat_exchange_phases.ts';
import { evaluateProximityAuras } from '../../src/rulesets/dnd35e/combat/proximity_aura_resolver.ts';
import {
  DND35E_IMMUNITY_KEY,
  DND35E_RULE_KEY,
  DR_BYPASS_KEY
} from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { resolveDragonTierSnapshot } from '../../src/rulesets/dnd35e/families/dragon_tier_effects.ts';
import { resolveActiveProgressionTier } from '../../src/rulesets/dnd35e/families/progression_tier_lookup.ts';
import { foldProgressionTierSnapshot } from '../../src/rulesets/dnd35e/families/progression_tier_projection.ts';
import { collectActorSpellLikeAbilities, resolveSlaCasterLevel } from '../../src/rulesets/dnd35e/magic/sla_scaling.ts';
import { executeDnD35eSpellCast } from '../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { resolveWeightedSpellLoadout } from '../../src/rulesets/dnd35e/magic/spell_loadout_resolver.ts';
import { isEntityInAntimagicZone } from '../../src/rulesets/dnd35e/magic/antimagic_zone.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { processAITurn } from '../../src/systems/ai.system.ts';
import { buildAnatomyEquipmentSlots } from '../../src/systems/inventory.system.ts';
import { resolveActorConditionSemantics } from '../../src/systems/status/status_condition_semantics.ts';
import {
  ComponentType,
  type FighterComponent,
  type PositionComponent,
  type StatusEffectsComponent
} from '../../src/types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { createLiveDnD35eActor, levelUpActorTo } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const SRD_TRUE_DRAGON_IDS: ReadonlyArray<string> = [
  'dragon_black',
  'dragon_blue',
  'dragon_green',
  'dragon_red',
  'dragon_white',
  'dragon_brass',
  'dragon_bronze',
  'dragon_copper',
  'dragon_gold',
  'dragon_silver'
];

const ALL_DRAGON_RACE_IDS: ReadonlyArray<string> = [
  ...SRD_TRUE_DRAGON_IDS,
  'dragon_iron',
  'dragon_purple',
  'wyvern'
];

function buildM242Arena(seed: number = 242001, width: number = 60, height: number = 60): GameState {
  initRNG(seed);
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  const campaignWithFactions = {
    ...campaign,
    factions: {
      ...campaign.factions,
      monsters: { player: 'hostile', monster: 'neutral', monsters: 'neutral' },
      monster: { ...(campaign.factions['monster'] ?? {}), player: 'hostile' },
      player: { ...(campaign.factions['player'] ?? {}), monster: 'hostile', monsters: 'hostile' }
    }
  };
  return buildOpenArenaState(campaignWithFactions, { width, height, playerX: 5, playerY: 5 }).state;
}

function makeDraft(
  name: string,
  raceId: string,
  classId: string = 'fighter',
  alignment: CharacterCreationDraft['alignment'] = 'TN',
  overrides?: Partial<CharacterCreationDraft>
): CharacterCreationDraft {
  return {
    characterName: name,
    raceId,
    classId,
    alignment,
    abilityMethod: 'point_buy',
    pointBuyBudget: 28,
    baseAbilityScores: { str: 14, dex: 12, con: 14, int: 12, wis: 12, cha: 16 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: {},
    selectedFeats: [],
    knownSpells: [],
    equipmentMode: 'custom',
    customEquipmentItems: [],
    ...overrides
  };
}

function spawnActor(
  state: GameState,
  opts: {
    readonly raceId: string;
    readonly name: string;
    readonly x: number;
    readonly y: number;
    readonly factionId: string;
    readonly classId?: string | undefined;
    readonly alignment?: CharacterCreationDraft['alignment'] | undefined;
    readonly isPlayer?: boolean | undefined;
    readonly draftOverrides?: Partial<CharacterCreationDraft> | undefined;
  }
): { readonly state: GameState; readonly entityId: EntityId } {
  return createLiveDnD35eActor(
    state,
    makeDraft(opts.name, opts.raceId, opts.classId ?? 'fighter', opts.alignment ?? 'TN', opts.draftOverrides),
    {
      factionId: opts.factionId,
      isPlayer: opts.isPlayer === true,
      x: opts.x,
      y: opts.y
    }
  );
}

function spawnNpcByArchetype(
  stateIn: GameState,
  opts: {
    readonly archetypeId: string;
    readonly name: string;
    readonly x: number;
    readonly y: number;
    readonly factionId?: string | undefined;
    readonly isPlayer?: boolean | undefined;
  }
): { readonly state: GameState; readonly entityId: EntityId } {
  let state: GameState = { ...stateIn, engineMode: EngineMode.TurnBased };
  const templateId = `test_tpl_${opts.archetypeId}`;
  const updatedCampaign = {
    ...state.campaign,
    entities: {
      ...state.campaign.entities,
      [templateId]: {
        id: templateId,
        name: opts.name,
        glyph: 'D',
        color: '#ef4444',
        archetypeId: opts.archetypeId
      }
    }
  };
  state = { ...state, campaign: updatedCampaign };
  if (opts.isPlayer) {
    const existing = state.entities.find((e) => getComponent(state, e, ComponentType.Player) !== undefined);
    if (existing !== undefined) state = removeEntity(state, existing);
  }
  const [s1, entityId] = createEntity(state);
  state = s1;
  if (opts.isPlayer) {
    state = addComponent(state, entityId, { type: ComponentType.Player });
  }
  state = addComponent(state, entityId, { type: ComponentType.Template, templateId });
  state = addComponent(state, entityId, { type: ComponentType.Actor, speed: 100 });
  state = addComponent(state, entityId, { type: ComponentType.Identity, name: opts.name, mannerisms: [] });
  state = addComponent(state, entityId, { type: ComponentType.Name, name: opts.name, description: opts.name });
  state = addComponent(state, entityId, { type: ComponentType.Position, x: opts.x, y: opts.y, z: 0 });
  state = addComponent(state, entityId, { type: ComponentType.Faction, factionId: opts.factionId ?? 'monsters' });
  if ((opts.factionId ?? 'monsters') === 'monsters') {
    state = addComponent(state, entityId, { type: ComponentType.Attitude, attitude: 'hostile' });
  }
  state = addComponent(state, entityId, {
    type: ComponentType.Fighter,
    hp: 100,
    maxHp: 100,
    attack: 5,
    defense: 10,
    level: 1,
    xp: 0,
    xpGiven: 0
  });
  state = addComponent(state, entityId, { type: ComponentType.Inventory, items: [], baseCapacity: 30 });
  state = addComponent(state, entityId, {
    type: ComponentType.Equipment,
    slots: buildAnatomyEquipmentSlots('quadruped')
  });
  state = addComponent(state, entityId, { type: ComponentType.StatusEffects, activeEffects: [] });
  state = onDnD35eEntitySpawned(state, entityId);
  state = updateSpatialIndex(state);
  return { state, entityId };
}

describe('Milestone 242 — True Dragon Races Parity (Live Pipeline)', () => {
  it('verifies RAW SRD 10-Dragon parity, zero legacy breathWeapon, DR ladders, and Silver/Copper/White traits', () => {
    const state = buildM242Arena();
    const sys = getDnD35SystemContent(state.campaign)!;

    for (const raceId of ALL_DRAGON_RACE_IDS) {
      const raceDef = sys.races[raceId]!;
      expect(raceDef).toBeDefined();
      expect((raceDef as Record<string, unknown>)['breathWeapon']).toBeUndefined();
      expect(raceDef.creatureType).toBe('dragon');
    }

    for (const raceId of SRD_TRUE_DRAGON_IDS) {
      const raceDef = sys.races[raceId]!;
      expect(raceDef.sourceOrigin).toBe('srd');
      const tiers = raceDef.rhdProgression?.tiers ?? [];
      expect(tiers.length).toBe(12);
      // SRD DR: tiers 1-4 undefined, tiers 5-6 5/magic, tiers 7-8 10/magic, tiers 9-10 15/magic, tiers 11-12 20/magic
      const expectedDr = [undefined, undefined, undefined, undefined, 5, 5, 10, 10, 15, 15, 20, 20];
      tiers.forEach((tier, idx) => {
        const expAmt = expectedDr[idx];
        if (expAmt === undefined) {
          expect(tier.damageReduction).toBeUndefined();
        } else {
          expect(tier.damageReduction?.amount).toBe(expAmt);
          expect(tier.damageReduction?.bypassTags).toContain(DR_BYPASS_KEY.Magic);
        }
      });
      expect(raceDef.innateSpellLoadout?.guaranteedSpells.length).toBeGreaterThan(0);
    }

    // Specific RAW spot checks across chromatic & metallic SRD dragons
    const silver = sys.races['dragon_silver']!;
    expect(silver.immunities).toContain('acid');
    expect(silver.immunities).toContain('cold');
    expect(silver.vulnerabilities).toContain('fire');
    expect(silver.rhdProgression!.tiers[11]!.innateCasterLevel).toBe(19);
    expect(silver.rhdProgression!.tiers[11]!.spellResistance).toBe(32);

    const gold = sys.races['dragon_gold']!;
    expect(gold.rhdProgression!.tiers[0]!.hitDice).toBe(8);
    expect(gold.rhdProgression!.tiers[11]!.hitDice).toBe(41);
    expect(gold.rhdProgression!.tiers[11]!.cr).toBe(27);
    expect(gold.rhdProgression!.tiers[11]!.spellResistance).toBe(33);

    const red = sys.races['dragon_red']!;
    const redAdultFolded = foldProgressionTierSnapshot(red, 'adult')!;
    expect(redAdultFolded.abilityDeltaFromBase.str).toBe(16);
    expect((red.defaultAbilityScores?.wis ?? 10) + redAdultFolded.abilityDeltaFromBase.wis).toBe(19);
    expect(red.rhdProgression!.tiers[11]!.hitDice).toBe(40);
    expect(red.rhdProgression!.tiers[11]!.cr).toBe(26);
    expect(red.rhdProgression!.tiers[0]!.levelAdjustment).toBe(4);
    expect(red.rhdProgression!.tiers[1]!.levelAdjustment).toBe(5);
    expect(red.rhdProgression!.tiers[2]!.levelAdjustment).toBe(6);

    const white = sys.races['dragon_white']!;
    expect(white.rhdProgression!.tiers[0]!.hitDice).toBe(3);
    expect(white.rhdProgression!.tiers[0]!.breathDiceCount).toBe(1);
    expect(white.rhdProgression!.tiers[11]!.breathDiceCount).toBe(12);
    expect(white.rhdProgression!.tiers[11]!.innateCasterLevel).toBe(13);
    expect(white.breathWeapons?.[0]?.dieType).toBe('d6');
    expect(white.movementModes?.burrow).toBe(30);
    expect(white.movementModes?.swim).toBe(60);

    const copper = sys.races['dragon_copper']!;
    expect(copper.breathWeapons?.[0]?.dieType).toBe('d4');
    expect(copper.rhdProgression!.tiers[0]!.hitDice).toBe(5);

    const brass = sys.races['dragon_brass']!;
    expect(brass.breathWeapons?.[0]?.dieType).toBe('d6');
    expect(brass.rhdProgression!.tiers[0]!.breathDiceCount).toBe(1);
    expect(brass.rhdProgression!.tiers[11]!.breathDiceCount).toBe(12);
    expect(brass.rhdProgression!.tiers[11]!.innateCasterLevel).toBe(19);
    expect(brass.movementModes?.burrow).toBe(30);
  });

  it('hydrates dragon_red tiers cleanly via resolveActiveProgressionTier SPOC, scales natural attacks, bypass tags, and 70-ft Great Wyrm cone reach', () => {
    let state = buildM242Arena(242010, 40, 40);
    const sys = getDnD35SystemContent(state.campaign)!;

    // 1. Wyrmling Red Dragon: Medium, no DR/magic => no DR_BYPASS_KEY.Magic on natural attacks
    const wyrmling = spawnNpcByArchetype(state, {
      archetypeId: 'dragon_red_wyrmling',
      name: 'RedWyrmling',
      x: 5,
      y: 5
    });
    state = wyrmling.state;
    const wyrmlingDnd = getDnD35EntityData(state, wyrmling.entityId);
    expect(wyrmlingDnd.raceId).toBe('dragon_red');
    expect(wyrmlingDnd.ageCategoryId).toBe('wyrmling');
    expect(wyrmlingDnd.weaponBypassTags).not.toContain(DR_BYPASS_KEY.Magic);
    expect(wyrmlingDnd.naturalWeapons.find((w) => w.id === 'bite')?.damageDice).toBe('1d8');

    const resolvedWyrmTier = resolveActiveProgressionTier(wyrmlingDnd, sys.races['dragon_red'], sys.classes);
    expect(resolvedWyrmTier?.tierId).toBe('wyrmling');
    // Fallback without explicit ageCategoryId resolves identically via RHD track
    expect(
      resolveActiveProgressionTier({ ageCategoryId: undefined, tracks: wyrmlingDnd.tracks }, sys.races['dragon_red'], sys.classes)?.tierId
    ).toBe('wyrmling');

    // 2. Adult Red Dragon: Huge, DR 5/magic => magic natural attack bypass + SLAs scaling by CL 7
    const adult = spawnNpcByArchetype(state, {
      archetypeId: 'dragon_red_adult',
      name: 'RedAdult',
      x: 20,
      y: 5
    });
    state = adult.state;
    const adultDnd = getDnD35EntityData(state, adult.entityId);
    expect(adultDnd.ageCategoryId).toBe('adult');
    expect(adultDnd.weaponBypassTags).toContain(DR_BYPASS_KEY.Magic);
    expect(adultDnd.naturalWeapons.find((w) => w.id === 'bite')?.damageDice).toBe('2d8');
    expect(adultDnd.naturalWeapons.find((w) => w.id === 'claw')?.damageDice).toBe('2d6');

    const adultSlas = collectActorSpellLikeAbilities(adultDnd, sys);
    const locateSla = adultSlas.find((s) => s.spellId === 'locate_object');
    expect(locateSla).toBeDefined();
    expect(locateSla?.casterLevelFormula).toBe('tier_or_caster_level');
    expect(resolveSlaCasterLevel(locateSla!, adultDnd, sys)).toBeGreaterThanOrEqual(7); // Adult innate CL = 7 >= tier 6

    // 3. Great Wyrm Red Dragon: Colossal, 70-ft Fire Cone hits target at 70 ft from footprint, misses at 80 ft
    const gw = spawnNpcByArchetype(state, {
      archetypeId: 'dragon_red_great_wyrm',
      name: 'RedGreatWyrm',
      x: 5,
      y: 25
    });
    state = gw.state;
    const gwDnd = getDnD35EntityData(state, gw.entityId);
    expect(gwDnd.ageCategoryId).toBe('great_wyrm');
    expect(gwDnd.naturalWeapons.find((w) => w.id === 'bite')?.damageDice).toBe('4d8');
    expect(resolveDragonTierSnapshot(sys.races['dragon_red']!, 'great_wyrm')?.tier.breathDiceCount).toBe(24);

    // Colossal footprint is 6x6 squares (occupying x: 5..10, y: 25..30, center y: 27). Edge-to-target distance from x=10:
    // Target at x=24, y=27 -> 14 squares = 70 ft (inside 70 ft cone!). Target at x=27, y=27 -> 17 squares = 85 ft (outside 70 ft).
    const nearTarget = spawnActor(state, { raceId: 'human', name: 'NearTarget', x: 24, y: 27, factionId: 'player' });
    state = nearTarget.state;
    const farTarget = spawnActor(state, { raceId: 'human', name: 'FarTarget', x: 27, y: 27, factionId: 'player' });
    state = farTarget.state;

    const nearHpBefore = (getComponent(state, nearTarget.entityId, ComponentType.Fighter) as FighterComponent).hp;
    const farHpBefore = (getComponent(state, farTarget.entityId, ComponentType.Fighter) as FighterComponent).hp;

    state = executeDragonBreathWeaponMode(state, gw.entityId, 'cone_of_fire', {
      targetPos: { x: 24, y: 27 },
      forcedSaveRoll: 20
    });
    const nearHpAfter = (getComponent(state, nearTarget.entityId, ComponentType.Fighter) as FighterComponent).hp;
    const farHpAfter = (getComponent(state, farTarget.entityId, ComponentType.Fighter) as FighterComponent).hp;
    expect(nearHpAfter).toBeLessThan(nearHpBefore);
    expect(farHpAfter).toBe(farHpBefore);
  });

  it('resolves deterministic NPC innate Sorcerer weighted spell loadouts and stacks PC Dragon innate + Sorcerer levels cleanly', () => {
    // Same seed -> identical weighted spell loadout for spawned Adult Red Dragons
    let stateA = buildM242Arena(242777);
    const dragonA = spawnNpcByArchetype(stateA, {
      archetypeId: 'dragon_red_adult',
      name: 'SmaugA',
      x: 10,
      y: 10
    });
    stateA = dragonA.state;

    let stateB = buildM242Arena(242777);
    const dragonB = spawnNpcByArchetype(stateB, {
      archetypeId: 'dragon_red_adult',
      name: 'SmaugB',
      x: 10,
      y: 10
    });
    stateB = dragonB.state;

    const sbA = getDnD35EntityData(stateA, dragonA.entityId).spellbooksByClass?.['sorcerer'];
    const sbB = getDnD35EntityData(stateB, dragonB.entityId).spellbooksByClass?.['sorcerer'];
    expect(sbA).toBeDefined();
    expect(sbA?.effectiveCasterLevel).toBe(7);
    expect(sbA?.knownSpellIds.length).toBeGreaterThan(0);
    // Zero duplicates
    expect(new Set(sbA!.knownSpellIds).size).toBe(sbA!.knownSpellIds.length);
    // Guaranteed castable spells (CL 7 Sorcerer casts up to 3rd-level spells: detect_magic [0], mage_armor/shield [1], fireball/haste [3])
    for (const req of ['detect_magic', 'mage_armor', 'shield', 'fireball', 'haste']) {
      expect(sbA!.knownSpellIds).toContain(req);
    }
    expect(sbA!.knownSpellIds).toEqual(sbB!.knownSpellIds);

    // Direct weighted pool test with custom pool + seeded determinism
    const sys = getDnD35SystemContent(stateA.campaign)!;
    const sorcClass = sys.classes['sorcerer']!;
    initRNG(9911);
    const pick1 = resolveWeightedSpellLoadout({
      spec: {
        guaranteedSpells: ['shield'],
        weightedPool: [
          { spellId: 'magic_missile', weight: 10 },
          { spellId: 'grease', weight: 1 },
          { spellId: 'true_strike', weight: 1 },
          { spellId: 'mage_armor', weight: 5 }
        ],
        fallbackToClassList: false
      },
      classDef: sorcClass,
      effectiveCasterLevel: 1,
      sysContent: sys
    });
    expect(pick1.knownSpellIds).toContain('shield');
    expect(pick1.knownSpellIds.length).toBe(2); // Sorcerer CL 1 knows 2 level-1 spells

    // PC Brass Dragon (Young = tier innate CL 1) leveling Sorcerer stacks CL without overwriting PC spells
    let pcState = buildM242Arena(242020);
    const pcDragon = spawnActor(pcState, {
      raceId: 'dragon_brass',
      name: 'BrassScholar',
      x: 5,
      y: 5,
      factionId: 'player',
      isPlayer: true,
      classId: 'dragon',
      alignment: 'CG',
      draftOverrides: {
        dragonAgeCategoryId: 'young',
        startingRacialHdCount: 10
      }
    });
    pcState = pcDragon.state;
    const initialPcSorc = getDnD35EntityData(pcState, pcDragon.entityId).spellbooksByClass?.['sorcerer'];
    expect(initialPcSorc?.effectiveCasterLevel).toBe(1); // Young Brass Dragon innate Sorcerer CL 1

    const lvlRes = levelUpActorTo(pcState, pcDragon.entityId, 'sorcerer', 11);
    const afterPcSorc = getDnD35EntityData(lvlRes, pcDragon.entityId).spellbooksByClass?.['sorcerer'];
    expect(afterPcSorc?.effectiveCasterLevel).toBe(11); // innate 1 + class 10 = 11
  });

  it('executes Live Dragon Frightful Presence (Ex) with HD thresholds, dragon exclusion, 24h save immunity, and Antimagic Field resilience', () => {
    let state = buildM242Arena(242030, 50, 50);

    // Adult Red Dragon (22 HD, Frightful Presence radius 6 * 30 = 180 ft) inside an Antimagic Field
    const dragon = spawnNpcByArchetype(state, {
      archetypeId: 'dragon_red_adult',
      name: 'TerrorRed',
      x: 10,
      y: 10,
      factionId: 'monsters'
    });
    state = dragon.state;
    const amfRes = executeDnD35eSpellCast(
      state,
      dragon.entityId,
      { x: 10, y: 10 },
      {
        classId: 'sorcerer',
        spellId: 'antimagic_field',
        bypassSlotSpend: true,
        bypassActionCost: true,
        casterLevelOverride: 11
      }
    );
    state = amfRes.state;
    expect(isEntityInAntimagicZone(state, dragon.entityId)).toBe(true);

    // (a) Low-HD Human (1 HD <= 4 HD) -> Panicked
    const peasant = spawnActor(state, { raceId: 'human', name: 'Peasant', x: 16, y: 10, factionId: 'player' });
    state = peasant.state;
    // (b) Mid-HD Human (5 HD, < 22 HD) -> Shaken
    const veteran = spawnActor(state, { raceId: 'human', name: 'Veteran', x: 17, y: 10, factionId: 'player' });
    state = levelUpActorTo(veteran.state, veteran.entityId, 'fighter', 5);
    // (c) Another Dragon (Wyrmling Brass, 4 HD) -> Immune via excludedTargetTagsAny: ['type:dragon']
    const rivalDragon = spawnNpcByArchetype(state, {
      archetypeId: 'dragon_brass_wyrmling',
      name: 'AlliedBrass',
      x: 16,
      y: 12,
      factionId: 'player'
    });
    state = rivalDragon.state;
    // (d) High-HD Target (22 HD >= dragon 22 HD) -> Immune via maxTargetHdBelowSource
    const legend = spawnActor(state, { raceId: 'human', name: 'Legend', x: 18, y: 10, factionId: 'player' });
    state = legend.state;
    const legendDnd = getDnD35EntityData(state, legend.entityId);
    state = setDnD35EntityData(state, legend.entityId, {
      ...legendDnd,
      tracks: [{ ...legendDnd.tracks[0]!, levels: 22 }]
    });

    // Trigger Frightful Presence with forced failed Will roll (1)
    state = evaluateProximityAuras(state, dragon.entityId, { forcedSaveRoll: 1 });

    expect(getDnD35EntityData(state, peasant.entityId).conditions).toContain('panicked');
    expect(getDnD35EntityData(state, veteran.entityId).conditions).toContain('shaken');
    expect(resolveActorConditionSemantics(state, peasant.entityId).causesForcedFlee).toBe(true);
    expect(resolveActorConditionSemantics(state, veteran.entityId).causesForcedFlee).toBe(false);
    expect(getDnD35EntityData(state, rivalDragon.entityId).conditions).not.toContain('panicked');
    expect(getDnD35EntityData(state, rivalDragon.entityId).conditions).not.toContain('shaken');
    expect(getDnD35EntityData(state, legend.entityId).conditions).not.toContain('panicked');
    expect(getDnD35EntityData(state, legend.entityId).conditions).not.toContain('shaken');

    // Successful Will save on a fresh target grants 24h per-source immunity cooldown
    const brave = spawnActor(state, { raceId: 'human', name: 'BraveKnight', x: 16, y: 14, factionId: 'player' });
    state = brave.state;
    state = evaluateProximityAuras(state, dragon.entityId, { forcedSaveRoll: 20 });
    expect(getDnD35EntityData(state, brave.entityId).conditions).not.toContain('shaken');
    const immMap = getDnD35EntityData(state, brave.entityId).auraImmunityUntilTurnBySource ?? {};
    expect(Object.keys(immMap).some((k) => k.includes('frightful_presence'))).toBe(true);

    // Subsequent trigger even with forced roll 1 still respects 24h save immunity
    state = evaluateProximityAuras(state, dragon.entityId, { forcedSaveRoll: 1 });
    expect(getDnD35EntityData(state, brave.entityId).conditions).not.toContain('panicked');
    expect(getDnD35EntityData(state, brave.entityId).conditions).not.toContain('shaken');
  });

  it('verifies all 5 Metallic secondary breaths, immunity gates, and Tier 1 forced_flee source-threat AI retreat', () => {
    let state = buildM242Arena(242040, 50, 50);

    // 1. Brass Sleep Gas: Elf & Undead immune, Human asleep
    const brass = spawnNpcByArchetype(state, { archetypeId: 'dragon_brass_wyrmling', name: 'BrassWyr', x: 10, y: 10 });
    state = brass.state;
    const sleeper = spawnActor(state, { raceId: 'human', name: 'Sleeper', x: 12, y: 10, factionId: 'player' });
    state = sleeper.state;
    const elf = spawnActor(state, { raceId: 'elf', name: 'AlertElf', x: 12, y: 11, factionId: 'player' });
    state = elf.state;

    state = executeDragonBreathWeaponMode(state, brass.entityId, 'cone_of_sleep_gas', {
      targetPos: { x: 12, y: 10 },
      forcedSaveRoll: 1
    });
    expect(getDnD35EntityData(state, sleeper.entityId).conditions).toContain('asleep');
    expect(getDnD35EntityData(state, elf.entityId).conditions).not.toContain('asleep');

    // 2. Silver Paralyzing Gas: Human paralyzed, other Dragon immune to paralysis
    const silver = spawnNpcByArchetype(state, { archetypeId: 'dragon_silver_wyrmling', name: 'SilverWyr', x: 10, y: 20 });
    state = silver.state;
    const frozenTarget = spawnActor(state, { raceId: 'human', name: 'Stiff', x: 12, y: 20, factionId: 'player' });
    state = frozenTarget.state;
    const immuneDragon = spawnNpcByArchetype(state, {
      archetypeId: 'dragon_gold_wyrmling',
      name: 'GoldAlly',
      x: 12,
      y: 21,
      factionId: 'player'
    });
    state = immuneDragon.state;

    state = executeDragonBreathWeaponMode(state, silver.entityId, 'cone_of_paralyzing_gas', {
      targetPos: { x: 12, y: 20 },
      forcedSaveRoll: 1
    });
    expect(getDnD35EntityData(state, frozenTarget.entityId).conditions).toContain('paralyzed');
    expect(getDnD35EntityData(state, immuneDragon.entityId).conditions).not.toContain('paralyzed');

    // 3. Copper Slow Gas & Gold Weakening Gas
    const copper = spawnNpcByArchetype(state, { archetypeId: 'dragon_copper_wyrmling', name: 'CopperWyr', x: 10, y: 30 });
    state = copper.state;
    const slowedTarget = spawnActor(state, { raceId: 'human', name: 'Slowed', x: 12, y: 30, factionId: 'player' });
    state = slowedTarget.state;
    state = executeDragonBreathWeaponMode(state, copper.entityId, 'cone_of_slow_gas', {
      targetPos: { x: 12, y: 30 },
      forcedSaveRoll: 1
    });
    expect(getDnD35EntityData(state, slowedTarget.entityId).conditions).toContain('slowed');

    const gold = spawnNpcByArchetype(state, { archetypeId: 'dragon_gold_very_young', name: 'GoldVY', x: 10, y: 40 });
    state = gold.state;
    const weakTarget = spawnActor(state, { raceId: 'human', name: 'Weakened', x: 13, y: 40, factionId: 'player' });
    state = weakTarget.state;
    const strBefore = getDnD35EntityData(state, weakTarget.entityId).abilityScores.str.damage ?? 0;
    state = executeDragonBreathWeaponMode(state, gold.entityId, 'cone_of_weakening_gas', {
      targetPos: { x: 13, y: 40 },
      forcedSaveRoll: 1
    });
    expect(getDnD35EntityData(state, weakTarget.entityId).abilityScores.str.damage ?? 0).toBe(strBefore + 2);

    // 4. Bronze Repulsion Gas (forced_flee): affects fear-immune actor, blocked by mind_affecting immunity,
    // and routes forcedFleeSourceEntityId into fleeBehavior so AI runs away from the Bronze Dragon!
    const bronze = spawnNpcByArchetype(state, {
      archetypeId: 'dragon_bronze_young_adult',
      name: 'BronzeYA',
      x: 25,
      y: 25,
      factionId: 'player'
    });
    state = bronze.state;

    // Fear-immune human (immune:fear, NOT immune:mind_affecting) -> still repelled!
    const fearImmuneOrc = spawnActor(state, {
      raceId: 'human',
      name: 'FearlessBandit',
      x: 30,
      y: 25,
      factionId: 'monsters'
    });
    state = fearImmuneOrc.state;
    const banditDnd = getDnD35EntityData(state, fearImmuneOrc.entityId);
    state = setDnD35EntityData(state, fearImmuneOrc.entityId, {
      ...banditDnd,
      immunities: [DND35E_IMMUNITY_KEY.Fear]
    });
    state = addComponent(state, fearImmuneOrc.entityId, {
      type: ComponentType.AI,
      profileId: 'default'
    });

    // Mind-affecting-immune target -> immune to Repulsion Gas
    const mindlessGolem = spawnActor(state, {
      raceId: 'iron_golem',
      name: 'MindlessConstruct',
      x: 30,
      y: 26,
      factionId: 'monsters'
    });
    state = mindlessGolem.state;

    // Another hostile enemy to the RIGHT of the bandit (Wait: another faction=='player' decoy to the RIGHT at x=33!)
    // Proves forced_flee tracks the Bronze Dragon (x=25, left), moving RIGHT (x=31) rather than fleeing from the decoy at x=33!
    const decoyAlly = spawnActor(state, {
      raceId: 'human',
      name: 'CloserDecoy',
      x: 32,
      y: 25,
      factionId: 'player'
    });
    state = decoyAlly.state;

    state = executeDragonBreathWeaponMode(state, bronze.entityId, 'cone_of_repulsion_gas', {
      targetPos: { x: 30, y: 25 },
      forcedSaveRoll: 1
    });

    const banditStatuses = getComponent(state, fearImmuneOrc.entityId, ComponentType.StatusEffects) as
      StatusEffectsComponent;
    const repEffect = banditStatuses.activeEffects.find((e) => e.effectId.includes('forced_flee'));
    expect(repEffect).toBeDefined();
    expect(repEffect?.sourceEntityId).toBe(bronze.entityId);

    const golemStatuses = getComponent(state, mindlessGolem.entityId, ComponentType.StatusEffects) as
      StatusEffectsComponent;
    expect(golemStatuses.activeEffects.some((e) => e.effectId.includes('forced_flee'))).toBe(false);

    const sem = resolveActorConditionSemantics(state, fearImmuneOrc.entityId);
    expect(sem.causesForcedFlee).toBe(true);
    expect(sem.forcedFleeSourceEntityId).toBe(bronze.entityId);

    // AI chooses to flee away from Bronze Dragon (x=25 -> steps toward higher x, away from x=25)
    const aiRes = processAITurn(state, fearImmuneOrc.entityId);
    expect(aiRes.intent?.type).toBe(IntentType.Move);
    if (aiRes.intent?.type === IntentType.Move) {
      const posBefore = getComponent(state, fearImmuneOrc.entityId, ComponentType.Position) as PositionComponent;
      const dxAfter = aiRes.intent.dx;
      // Moving away from Bronze Dragon at x=25 means dx > 0 (moving east/right) or dy != 0 increasing distance from (25,25)
      const distBefore = Math.hypot(posBefore.x - 25, posBefore.y - 25);
      const distAfter = Math.hypot(posBefore.x + dxAfter - 25, posBefore.y + aiRes.intent.dy - 25);
      expect(distAfter).toBeGreaterThan(distBefore);
    }

    // Verify frightened also emits causesForcedFlee via condition:forced_flee
    const frightenedNpc = spawnActor(state, { raceId: 'human', name: 'FrightenedNpc', x: 5, y: 5, factionId: 'monsters' });
    state = setDnD35EntityData(frightenedNpc.state, frightenedNpc.entityId, {
      ...getDnD35EntityData(frightenedNpc.state, frightenedNpc.entityId),
      conditions: ['frightened']
    });
    expect(resolveActorConditionSemantics(state, frightenedNpc.entityId).causesForcedFlee).toBe(true);
  });

  it('verifies Wyvern improved_grab rider, Purple Dragon Night Flier hide rule override, all 7 new SLA spells, and save/load round-trip', () => {
    let state = buildM242Arena(242050, 50, 50);

    // 1. Wyvern talon triggers improved_grab on smaller prey (Medium human vs Huge Wyvern)
    const wyvern = spawnNpcByArchetype(state, { archetypeId: 'wyvern', name: 'Wyvern1', x: 10, y: 10 });
    state = wyvern.state;
    const prey = spawnActor(state, { raceId: 'human', name: 'Prey', x: 11, y: 10, factionId: 'player' });
    state = prey.state;
    const wyvEval = evaluateDnD35eEntityDAG(state, wyvern.entityId)!;
    const preyEval = evaluateDnD35eEntityDAG(state, prey.entityId)!;
    const talon = wyvEval.dndData.naturalWeapons.find((w) => w.id === 'talon')!;
    expect(talon.riders?.some((r) => r.type === 'improved_grab')).toBe(true);
    state = resolveNaturalWeaponOnHitRiders({
      state,
      attackerId: wyvern.entityId,
      defenderId: prey.entityId,
      onHitRiders: talon.riders!,
      rawPhysicalDamage: 8,
      weaponDamageType: talon.damageType,
      bypassTags: [],
      attackerData: wyvEval.dndData,
      defenderData: preyEval.dndData,
      attackerSelfTags: wyvEval.selfTags ?? [],
      defenderSelfTags: preyEval.selfTags ?? [],
      attackerEval: wyvEval,
      defenderEval: preyEval
    });
    expect(getDnD35EntityData(state, prey.entityId).conditions).toContain('grappled');

    // 2. Purple Dragon Night Flier: env:night + move:flying -> IgnoreSkillSizePenaltyHide active (+10 racial, removes -4 Large penalty)!
    const purple = spawnNpcByArchetype(state, {
      archetypeId: 'dragon_purple_very_young',
      name: 'NightPurple',
      x: 15,
      y: 10
    });
    state = purple.state;
    const dayPurpleDag = evaluateDnD35eEntityDAG(state, purple.entityId)!;
    const nightPurpleDag = evaluateDnD35eEntityDAG(state, purple.entityId, {
      selfTags: ['env:night', 'move:flying']
    })!;
    expect(nightPurpleDag.ruleOverrides?.some((ro) => ro.ruleKey === DND35E_RULE_KEY.IgnoreSkillSizePenaltyHide)).toBe(
      true
    );
    const dayHide = dayPurpleDag.resolvedSkills?.['hide']?.totalBonus ?? 0;
    const nightHide = nightPurpleDag.resolvedSkills?.['hide']?.totalBonus ?? 0;
    expect(nightHide - dayHide).toBe(14); // +10 racial Night Flier + 4 removed Large hide size penalty

    // 3. All 7 new combat dragon SLA spells resolve via executeDnD35eSpellCast
    const gwGold = spawnNpcByArchetype(state, {
      archetypeId: 'dragon_gold_great_wyrm',
      name: 'GoldCaster',
      x: 20,
      y: 20,
      factionId: 'player'
    });
    state = gwGold.state;
    const dummy = spawnActor(state, { raceId: 'human', name: 'SpellDummy', x: 24, y: 20, factionId: 'monsters' });
    state = dummy.state;

    for (const spellId of [
      'spider_climb',
      'gust_of_wind',
      'wall_of_ice',
      'dominate_person',
      'insect_plague',
      'reverse_gravity',
      'sunburst'
    ]) {
      const target = spellId === 'spider_climb' ? { x: 20, y: 20 } : { x: 24, y: 20 };
      const res = executeDnD35eSpellCast(state, gwGold.entityId, target, {
        classId: 'sorcerer',
        spellId,
        isSpellLikeAbility: true,
        bypassSlotSpend: true,
        bypassActionCost: true,
        casterLevelOverride: 20
      });
      state = res.state;
      expect(res.success).toBe(true);
    }

    // 4. Save / Load serialization round-trip preserves dragon tier, innate spellbook, weighted picks, and status anchor
    const serialized = serializeGameState(state);
    const jsonClone = JSON.parse(JSON.stringify(serialized));
    const restored = deserializeGameState(jsonClone, state.campaign, state.campaignId);
    const restoredGold = getDnD35EntityData(restored, gwGold.entityId);
    expect(restoredGold.ageCategoryId).toBe('great_wyrm');
    expect(restoredGold.raceId).toBe('dragon_gold');
    expect(restoredGold.spellbooksByClass?.['sorcerer']?.effectiveCasterLevel).toBe(19);
    expect(restoredGold.spellbooksByClass?.['sorcerer']?.knownSpellIds).toEqual(
      getDnD35EntityData(state, gwGold.entityId).spellbooksByClass?.['sorcerer']?.knownSpellIds
    );
  });
});
