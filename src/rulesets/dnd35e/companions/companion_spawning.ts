import { addComponent, createEntity, getComponent } from '../../../core/ecs/ecs_core.ts';
import { updateControllerLink } from '../../../systems/companion_commands.system.ts';
import { buildAnatomyEquipmentSlots } from '../../../systems/inventory.system.ts';
import type { AnatomyBodyPlan } from '../../../systems/inventory/equipment_slots.ts';
import type { CommandTrickId } from '../../../types/command_authority.types.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type FighterComponent,
  type PositionComponent,
  type TagsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { hydrateArchetypeData } from '../archetype_resolver.ts';
import { STARTER_CLASS_COMPANION_TRICKS } from '../constants/leadership.constants.ts';
import { evaluateDnD35ActorStatDAG } from '../modifiers/dag_resolver.ts';
import { getDnD35Race, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';
import {
  getDnD35SystemContent,
  type DnD35RaceDefinition,
  type DnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import type { DnD35SummonLadderDescriptor } from '../types/system/effect_system.types.ts';
import {
  COMPANION_DEFAULT_AI_PROFILE_ID,
  COMPANION_INVENTORY_BASE_CAPACITY,
  findAdjacentCompanionSpawnTile
} from './companion_advancement.ts';

export function upsertLinkedServantActor(
  state: GameState,
  masterEntityId: EntityId,
  masterPos: PositionComponent,
  tags: ReadonlyArray<string>,
  grantedTags: ReadonlyArray<string>,
  spec: {
    readonly name: string;
    readonly renderChar: string;
    readonly renderColor: string;
    readonly hp: number;
    readonly attack: number;
    readonly ac: number;
    readonly hd: number;
    readonly bodyPlan: AnatomyBodyPlan;
    readonly dndData: DnD35EntityData;
  }
): { readonly state: GameState; readonly entityId: EntityId } {
  let nextState = state;
  const existingId = nextState.entities.find((id) => {
    const link = getComponent(nextState, id, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
    if (!link || link.controllerEntityId !== masterEntityId || !tags.some((t) => link.tags.includes(t))) {
      return false;
    }
    const fighter = getComponent(nextState, id, ComponentType.Fighter) as FighterComponent | undefined;
    const death = getComponent(nextState, id, ComponentType.Death);
    return fighter !== undefined && fighter.hp > 0 && !death;
  });

  const isClassAnimalCompanion =
    tags.includes('animal_companion') && !tags.includes('tamed_beast') && !tags.includes('purchased_beast');
  const starterClassCompanionTricks: ReadonlyArray<CommandTrickId> = [
    ...STARTER_CLASS_COMPANION_TRICKS,
    'attack_unnatural'
  ];

  if (existingId !== undefined) {
    const prevLink = getComponent(nextState, existingId, ComponentType.ControllerLink) as
      ControllerLinkComponent | undefined;
    nextState = updateControllerLink(nextState, existingId, {
      controllerEntityId: masterEntityId,
      tags,
      shareInitiative: true,
      ...(isClassAnimalCompanion && prevLink?.trainedTricks === undefined
        ? { generalPurpose: 'combat_riding' as const, trainedTricks: starterClassCompanionTricks }
        : {})
    });
    if (!getComponent(nextState, existingId, ComponentType.AI)) {
      nextState = addComponent(nextState, existingId, {
        type: ComponentType.AI,
        profileId: COMPANION_DEFAULT_AI_PROFILE_ID
      });
    }
    const fighter = getComponent(nextState, existingId, ComponentType.Fighter) as FighterComponent | undefined;
    if (fighter) {
      nextState = addComponent(nextState, existingId, {
        ...fighter,
        level: spec.hd,
        maxHp: spec.hp,
        hp: Math.min(fighter.hp, spec.hp),
        attack: spec.attack,
        defense: spec.ac
      });
    }
    if (grantedTags.length > 0) {
      const prevTags =
        (getComponent(nextState, existingId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
      nextState = addComponent(nextState, existingId, {
        type: ComponentType.Tags,
        tags: Array.from(new Set([...prevTags, ...grantedTags]))
      });
    }
    return { state: setDnD35EntityData(nextState, existingId, spec.dndData), entityId: existingId };
  }

  const spawnPos = findAdjacentCompanionSpawnTile(nextState, masterPos, spec.dndData);
  const [createdState, entId] = createEntity(nextState);
  nextState = createdState;
  const initialComponents = [
    {
      type: ComponentType.Actor,
      speed: 100,
      ...(spec.dndData.movementModes !== undefined ? { movementModes: spec.dndData.movementModes } : {})
    },
    { type: ComponentType.Position, x: spawnPos.x, y: spawnPos.y },
    { type: ComponentType.Renderable, glyph: spec.renderChar, fg: spec.renderColor, bg: '#000000' },
    {
      type: ComponentType.ControllerLink,
      controllerEntityId: masterEntityId,
      role: 'companion' as const,
      tags,
      shareInitiative: true,
      stance: tags.includes('familiar') ? ('passive' as const) : ('defensive' as const),
      ...(isClassAnimalCompanion
        ? { generalPurpose: 'combat_riding' as const, trainedTricks: starterClassCompanionTricks }
        : {})
    },
    { type: ComponentType.AI, profileId: COMPANION_DEFAULT_AI_PROFILE_ID },
    { type: ComponentType.Faction, factionId: 'player' },
    { type: ComponentType.Attitude, attitude: 'helpful' as const },
    { type: ComponentType.Identity, name: spec.name, mannerisms: ['loyal'] },
    {
      type: ComponentType.Fighter,
      hp: spec.hp,
      maxHp: spec.hp,
      attack: spec.attack,
      defense: spec.ac,
      level: spec.hd,
      xp: 0,
      xpGiven: 0
    },
    { type: ComponentType.Inventory, items: [], baseCapacity: COMPANION_INVENTORY_BASE_CAPACITY },
    { type: ComponentType.Equipment, slots: buildAnatomyEquipmentSlots(spec.bodyPlan) },
    ...(grantedTags.length > 0 ? [{ type: ComponentType.Tags, tags: Array.from(new Set(grantedTags)) } as const] : [])
  ] as const;
  for (const comp of initialComponents) {
    nextState = addComponent(nextState, entId, comp);
  }
  return { state: setDnD35EntityData(nextState, entId, spec.dndData), entityId: entId };
}

/**
 * Spawns or hydrates a freshly summoned creature directly from a D&D 3.5e `raceDef` at `(x, y)`
 * aligned with `factionId`, attaching authentic HD/HP/AC/attack, movement modes, and anatomy slots.
 */
export function spawnSummonedRaceActor(params: {
  readonly state: GameState;
  readonly raceDef: DnD35RaceDefinition;
  readonly x: number;
  readonly y: number;
  readonly z?: number | undefined;
  readonly factionId: string;
  readonly controllerEntityId: EntityId;
  readonly expirationTurn: number;
  readonly extraModifiers?: ReadonlyArray<NonNullable<DnD35EntityData['statModifiers']>[number]> | undefined;
  readonly sysContent?: DnD35SystemContent | undefined;
}): { readonly state: GameState; readonly entityId: EntityId } {
  const { state, raceDef, x, y, z, factionId, controllerEntityId, expirationTurn, extraModifiers, sysContent } = params;
  const hydrated = hydrateArchetypeData(
    raceDef,
    undefined,
    sysContent as unknown as Record<string, unknown> | undefined
  );
  const dndData: DnD35EntityData =
    extraModifiers && extraModifiers.length > 0
      ? { ...hydrated, statModifiers: [...(hydrated.statModifiers ?? []), ...extraModifiers] }
      : hydrated;
  const dagStats = evaluateDnD35ActorStatDAG({
    baseSize: dndData.sizeCategory,
    rawAbilities: dndData.abilityScores,
    tracks: dndData.tracks,
    baseNaturalArmor: dndData.naturalArmorBonus,
    statModifiers: dndData.statModifiers ?? []
  });
  const totalHd = Math.max(
    1,
    dndData.tracks.reduce((sum, t) => sum + t.levels, 0)
  );
  const [createdState, entId] = createEntity(state);
  let nextState = createdState;
  const comps = [
    {
      type: ComponentType.Actor,
      speed: 100,
      ...(dndData.movementModes !== undefined ? { movementModes: dndData.movementModes } : {})
    },
    { type: ComponentType.Position, x, y, ...(z !== undefined && z !== 0 ? { z } : {}) },
    { type: ComponentType.Renderable, glyph: raceDef.name.charAt(0).toUpperCase(), fg: '#f8fafc', bg: '#000000' },
    {
      type: ComponentType.ControllerLink,
      controllerEntityId,
      tags: ['summon', 'temporary_ally'],
      shareInitiative: true,
      stance: 'aggressive' as const,
      expirationTurn
    },
    { type: ComponentType.AI, profileId: COMPANION_DEFAULT_AI_PROFILE_ID },
    { type: ComponentType.Faction, factionId },
    { type: ComponentType.Attitude, attitude: 'helpful' as const },
    { type: ComponentType.Identity, name: raceDef.name, mannerisms: ['summoned'] },
    {
      type: ComponentType.Fighter,
      hp: dagStats.maxHp,
      maxHp: dagStats.maxHp,
      attack: dagStats.attackBonus,
      defense: dagStats.acBreakdown.fullAC,
      level: totalHd,
      xp: 0,
      xpGiven: 0
    },
    { type: ComponentType.Inventory, items: [], baseCapacity: COMPANION_INVENTORY_BASE_CAPACITY },
    { type: ComponentType.Equipment, slots: buildAnatomyEquipmentSlots(raceDef.anatomyBodyPlan ?? 'quadruped') }
  ] as const;
  for (const comp of comps) {
    nextState = addComponent(nextState, entId, comp);
  }
  nextState = setDnD35EntityData(nextState, entId, dndData);
  return { state: nextState, entityId: entId };
}

/**
 * Activates a feat-granted or class-feature `summonEffectUnit` (`DnD35SummonLadderDescriptor`),
 * selecting the highest tier unlocked at `actorLevel`, checking and decrementing its daily use pool,
 * and spawning the summoned actor (`cartridge:feat-level-summon-activation-and-use-pools`).
 */
export function activateFeatLevelSummonUnit(
  state: GameState,
  actorId: EntityId,
  unit: DnD35SummonLadderDescriptor,
  remainingDailyUses: number,
  actorLevel = 1
): {
  readonly state: GameState;
  readonly summoned: boolean;
  readonly remainingDailyUses: number;
  readonly entityIds: ReadonlyArray<EntityId>;
} {
  if (remainingDailyUses <= 0) {
    return { state, summoned: false, remainingDailyUses: 0, entityIds: [] };
  }
  const matchingTiers = unit.tiersByMinLevel
    .filter((t) => actorLevel >= t.minLevel)
    .sort((a, b) => b.minLevel - a.minLevel);
  const chosenTier = matchingTiers[0] ?? unit.tiersByMinLevel[0];
  if (!chosenTier) {
    return { state, summoned: false, remainingDailyUses, entityIds: [] };
  }
  const raceDef = getDnD35Race(state.campaign.systemContent, chosenTier.raceId);
  if (!raceDef) {
    return { state, summoned: false, remainingDailyUses, entityIds: [] };
  }
  const actorPos = (getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined) ?? {
    type: ComponentType.Position,
    x: 0,
    y: 0
  };
  const durationRounds = Math.max(1, actorLevel * unit.durationRoundsPerLevel);
  const sysContent = getDnD35SystemContent(state.campaign);
  const res = spawnSummonedRaceActor({
    state,
    raceDef,
    x: actorPos.x + 1,
    y: actorPos.y,
    factionId: 'player',
    controllerEntityId: actorId,
    expirationTurn: (state.globalTurn ?? 0) + durationRounds,
    ...(sysContent ? { sysContent } : {})
  });
  return {
    state: res.state,
    summoned: true,
    remainingDailyUses: remainingDailyUses - 1,
    entityIds: [res.entityId]
  };
}
