import { addComponent, createEntity, getComponent, removeEntity } from '../../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../../src/core/rng.ts';
import {
  applyCharacterCreationToPlayer,
  type CharacterCreationDraft
} from '../../../src/rulesets/dnd35e/character_builder.ts';
import { applyLevelUpToActor } from '../../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import { getDnD35Archetype, hydrateArchetypeData } from '../../../src/rulesets/dnd35e/archetype_resolver.ts';
import { setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { buildAnatomyEquipmentSlots } from '../../../src/systems/inventory/equipment_slots.ts';
import { ComponentType } from '../../../src/types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../../src/types/game-state.types.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';

/**
 * Creates a clean TurnBased open-arena GameState loaded with `dnd35e-crypt` + full SRD System Content.
 */
export function buildAfflictionArena(seed = 23001): {
  readonly state: GameState;
  readonly playerId: EntityId;
} {
  initRNG(seed);
  const baseCampaign = loadCampaignFromDisk('dnd35e-crypt');
  const arena = buildOpenArenaState(baseCampaign, { playerX: 5, playerY: 5, playerHp: 80 });
  const state = { ...arena.state, engineMode: EngineMode.TurnBased };
  return { state, playerId: arena.playerId };
}

/**
 * Creates and hydrates a D&D 3.5e character through the real creation + level-up pipeline.
 */
export function createHydratedHero(
  stateIn: GameState,
  opts: {
    readonly name: string;
    readonly raceId: string;
    readonly classId: string;
    readonly level?: number;
    readonly isPlayer?: boolean;
    readonly factionId?: string;
    readonly alignment?: CharacterCreationDraft['alignment'];
    readonly abilityScores?: CharacterCreationDraft['baseAbilityScores'];
    readonly skillRanks?: Readonly<Record<string, number>>;
    readonly feats?: ReadonlyArray<string>;
    readonly knownSpells?: ReadonlyArray<string>;
    readonly x?: number;
    readonly y?: number;
  }
): { readonly state: GameState; readonly entityId: EntityId } {
  let state = stateIn;
  let entityId: EntityId;
  if (opts.isPlayer) {
    const existing = state.entities.find((e) => getComponent(state, e, ComponentType.Player) !== undefined);
    if (existing !== undefined) state = removeEntity(state, existing);
  }
  const [s1, createdId] = createEntity(state, opts.name);
  state = s1;
  entityId = createdId;

  if (opts.isPlayer) {
    state = addComponent(state, entityId, { type: ComponentType.Player });
  }
  state = addComponent(state, entityId, { type: ComponentType.Actor, speed: 100 });
  state = addComponent(state, entityId, { type: ComponentType.Identity, name: opts.name, mannerisms: [] });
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
    hp: 60,
    maxHp: 60,
    attack: 5,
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

  const draft: CharacterCreationDraft = {
    characterName: opts.name,
    raceId: opts.raceId,
    classId: opts.classId,
    alignment: opts.alignment ?? (opts.classId === 'monk' || opts.classId === 'paladin' ? 'LG' : 'NG'),
    abilityMethod: 'point_buy',
    pointBuyBudget: 36,
    baseAbilityScores: opts.abilityScores ?? { str: 14, dex: 12, con: 14, int: 12, wis: 16, cha: 12 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { ...(opts.skillRanks ?? {}) },
    selectedFeats: [...(opts.feats ?? ['toughness'])],
    knownSpells: [...(opts.knownSpells ?? [])],
    equipmentMode: 'custom',
    customEquipmentItems: []
  };
  state = applyCharacterCreationToPlayer(state, entityId, draft);

  const targetLevel = opts.level ?? 1;
  for (let lvl = 2; lvl <= targetLevel; lvl++) {
    const res = applyLevelUpToActor(state, entityId, {
      classId: opts.classId,
      hpMethod: 'fixed',
      addedSkillRanks: {},
      selectedFeats: []
    });
    if (!res.success) {
      throw new Error(`createHydratedHero failed level ${lvl} for ${opts.name} (${opts.classId}): ${res.errorReason ?? 'unknown'}`);
    }
    state = res.state;
  }

  return { state, entityId };
}

/**
 * Creates a monster actor hydrated directly from its SRD race definition (`giant_spider`, `dire_rat`, `mummy`).
 */
export function createHydratedMonster(
  stateIn: GameState,
  opts: {
    readonly name: string;
    readonly raceId: string;
    readonly x?: number;
    readonly y?: number;
    readonly factionId?: string;
  }
): { readonly state: GameState; readonly entityId: EntityId } {
  let state = stateIn;
  const sys = getDnD35SystemContent(state.campaign)!;
  const archetype = getDnD35Archetype(sys, opts.raceId);
  if (!archetype) {
    throw new Error(`Missing SRD race archetype "${opts.raceId}"`);
  }
  const hydrated = hydrateArchetypeData(archetype, undefined, sys);
  const [s1, entityId] = createEntity(state, opts.name);
  state = s1;
  state = addComponent(state, entityId, { type: ComponentType.Actor, speed: 100 });
  state = addComponent(state, entityId, { type: ComponentType.Identity, name: opts.name, mannerisms: [] });
  state = addComponent(state, entityId, {
    type: ComponentType.Position,
    x: opts.x ?? 6,
    y: opts.y ?? 5,
    z: 0
  });
  state = addComponent(state, entityId, {
    type: ComponentType.Faction,
    factionId: opts.factionId ?? 'monster'
  });
  state = addComponent(state, entityId, { type: ComponentType.Attitude, attitude: 'hostile' });
  state = addComponent(state, entityId, {
    type: ComponentType.Fighter,
    hp: 40,
    maxHp: 40,
    attack: 4,
    defense: 12,
    level: hydrated.rhdCount || 1,
    xp: 0,
    xpGiven: 100
  });
  state = setDnD35EntityData(state, entityId, hydrated);
  return { state, entityId };
}
