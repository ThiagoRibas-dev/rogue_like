/**
 * @file Authentic live-pipeline D&D 3.5e character builders for tests (`Rule #22` & `Rule #23`).
 */

import { addComponent, createEntity, getPlayerEntityId, removeEntity } from '../../src/core/ecs/ecs_core.ts';
import {
  applyCharacterCreationToPlayer,
  applyLevelUpToActor,
  type CharacterCreationDraft
} from '../../src/rulesets/dnd35e/character_builder.ts';
import { computeLevelUpFeatSlots, isFeatAllowedInSlot } from '../../src/rulesets/dnd35e/builder/builder_feats.ts';
import { buildPostLevelUpPrerequisiteContext } from '../../src/rulesets/dnd35e/builder/builder_validation.ts';
import { evaluatePrerequisiteAST } from '../../src/rulesets/dnd35e/prerequisites.ts';
import { aggregateProgressionChassis } from '../../src/rulesets/dnd35e/progression.ts';
import { getDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { buildAnatomyEquipmentSlots } from '../../src/systems/inventory.system.ts';
import { ComponentType } from '../../src/types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../src/types/game-state.types.ts';

/**
 * Spawns a live D&D 3.5e actor (replacing any existing player when `opts.isPlayer === true`)
 * and hydrates all class/race/feat/spellbook layers through {@link applyCharacterCreationToPlayer}.
 */
export function createLiveDnD35eActor(
  stateIn: GameState,
  draft: CharacterCreationDraft,
  opts: {
    readonly isPlayer?: boolean | undefined;
    readonly factionId?: string | undefined;
    readonly x?: number | undefined;
    readonly y?: number | undefined;
    readonly z?: number | undefined;
    readonly mode?: EngineMode | undefined;
    readonly description?: string | undefined;
  } = {}
): { readonly state: GameState; readonly entityId: EntityId } {
  let state: GameState = { ...stateIn, engineMode: opts.mode ?? EngineMode.TurnBased };
  if (opts.isPlayer) {
    const existing = getPlayerEntityId(state);
    if (existing !== undefined) {
      state = removeEntity(state, existing);
    }
  }
  const [s1, entityId] = createEntity(state);
  state = s1;
  if (opts.isPlayer) {
    state = addComponent(state, entityId, { type: ComponentType.Player });
  }
  state = addComponent(state, entityId, { type: ComponentType.Actor, speed: 100 });
  state = addComponent(state, entityId, {
    type: ComponentType.Identity,
    name: draft.characterName,
    mannerisms: []
  });
  state = addComponent(state, entityId, {
    type: ComponentType.Name,
    name: draft.characterName,
    description: opts.description ?? 'Live D&D 3.5e test actor'
  });
  state = addComponent(state, entityId, {
    type: ComponentType.Position,
    x: opts.x ?? 5,
    y: opts.y ?? 5,
    z: opts.z ?? 0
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
  state = addComponent(state, entityId, { type: ComponentType.Inventory, items: [], baseCapacity: 30 });
  state = addComponent(state, entityId, {
    type: ComponentType.Equipment,
    slots: buildAnatomyEquipmentSlots('humanoid_biped')
  });
  state = addComponent(state, entityId, { type: ComponentType.StatusEffects, activeEffects: [] });
  state = applyCharacterCreationToPlayer(state, entityId, draft);
  return { state, entityId };
}

/**
 * Chronologically advances `entityId` up to `targetHd` via {@link applyLevelUpToActor},
 * auto-selecting eligible non-parameterized feats unless explicit `featOverridesByHd` are provided.
 */
export function levelUpActorTo(
  stateIn: GameState,
  entityId: EntityId,
  classId: string,
  targetHd: number,
  options?: {
    readonly featOverridesByHd?: Readonly<Record<number, string>> | undefined;
    readonly skillPointTarget?: string | undefined;
    readonly abilityIncreaseKey?: 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha' | undefined;
  }
): GameState {
  let state = stateIn;
  const sys = getDnD35SystemContent(state.campaign)!;
  const classDef = sys.classes[classId]!;
  for (let hd = 2; hd <= targetHd; hd++) {
    const dnd = getDnD35EntityData(state, entityId);
    const curClsLvl = dnd.tracks.find((t) => t.trackId === classId)?.levels ?? 0;
    const prevHd = aggregateProgressionChassis(dnd.tracks, 0, dnd.levelAdjustment ?? 0).totalHD;
    const nextHd = prevHd + 1;
    const slots = computeLevelUpFeatSlots(classDef, curClsLvl + 1, nextHd, dnd.selectedAcfs ?? []);
    const picked: string[] = [];
    for (const slot of slots) {
      const preferred = options?.featOverridesByHd?.[nextHd];
      if (preferred && !dnd.feats.includes(preferred) && !picked.includes(preferred)) {
        picked.push(preferred);
        continue;
      }
      const ctx = buildPostLevelUpPrerequisiteContext(
        dnd,
        { classId, hpMethod: 'average', selectedFeats: picked, addedSkillRanks: {} },
        classDef,
        sys,
        picked,
        [],
        []
      );
      const cand = Object.values(sys.feats).find((f) => {
        if (f.targetCategory || f.requiresWeaponChoice || f.requiresSkillChoice || f.requiresSpellSchoolChoice) {
          return false;
        }
        if (dnd.feats.includes(f.id) || picked.includes(f.id)) return false;
        if (!isFeatAllowedInSlot(f, slot)) return false;
        return slot.ignorePrerequisites === true || !f.prerequisites || evaluatePrerequisiteAST(f.prerequisites, ctx);
      });
      if (!cand) throw new Error(`No feat candidate at HD ${nextHd}`);
      picked.push(cand.id);
    }
    const addedSkillRanks: Record<string, number> = options?.skillPointTarget ? { [options.skillPointTarget]: 1 } : {};
    const res = applyLevelUpToActor(state, entityId, {
      classId,
      hpMethod: 'average',
      selectedFeats: picked,
      addedSkillRanks,
      ...(nextHd % 4 === 0
        ? { abilityScoreIncrease: options?.abilityIncreaseKey ?? (classId === 'cleric' ? 'wis' : 'int') }
        : {})
    });
    if (!res.success) {
      throw new Error(`Level up failed at HD ${nextHd}: ${res.error ?? 'unknown'}`);
    }
    state = res.state;
  }
  return state;
}

/** Builds a baseline Cleric draft (Sun + Good domains) parameterized by deity ID and alignment. */
export function buildClericDraft(
  name: string,
  deityId = 'pelor',
  alignment: CharacterCreationDraft['alignment'] = 'LG'
): CharacterCreationDraft {
  return {
    characterName: name,
    raceId: 'human',
    classId: 'cleric',
    alignment,
    deityId,
    abilityMethod: 'point_buy',
    pointBuyBudget: 36,
    baseAbilityScores: { str: 16, dex: 12, con: 14, int: 12, wis: 18, cha: 14 },
    selectedAcfs: [],
    domains: ['sun', 'good'],
    prohibitedSchools: [],
    skillRanks: { concentration: 4, spellcraft: 4 },
    selectedFeats: ['toughness', 'combat_casting'],
    knownSpells: [],
    equipmentMode: 'custom',
    customEquipmentItems: []
  };
}
