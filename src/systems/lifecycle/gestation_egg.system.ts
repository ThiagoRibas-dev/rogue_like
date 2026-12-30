import {
  DEFAULT_EGG_INCUBATION_DAYS,
  DEFAULT_HUMANOID_STAGE_TABLE_ID,
  OFFSPRING_FACET_MUTATION_RANGE,
  OFFSPRING_KIN_BOND_STRENGTH,
  TAG_LIFECYCLE_HYBRID,
  TAG_PREFIX_SPECIES
} from '../../constants/lifecycle.constants.ts';
import {
  DEFAULT_FACET_NEUTRAL,
  FACET_EXTREME_HIGH_THRESHOLD,
  FACET_EXTREME_LOW_THRESHOLD,
  PERSONALITY_VALUE_MAX,
  PERSONALITY_VALUE_MIN,
  PREFERENCE_MAX_AFFINITY,
  PREFERENCE_MIN_AFFINITY
} from '../../constants/personality.constants.ts';
import {
  BOND_ROLE_TAG_KIN,
  BOND_ROLE_TAG_OFFSPRING,
  BOND_ROLE_TAG_PARENT,
  BOND_ROLE_TAG_POLARITY_POSITIVE
} from '../../constants/social.constants.ts';
import { withEcsBatch } from '../../core/ecs/ecs_batch.ts';
import { addComponent, getComponent, removeEntity } from '../../core/ecs/ecs_core.ts';
import { createDefaultMemoryComponent, resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { spawnItem } from '../../core/ecs/ecs_item_promoter.ts';
import { getEntitiesAtPosition } from '../../core/ecs/ecs_spatial.ts';
import { spawnEntity } from '../../core/ecs/ecs_spawner.ts';
import { rng } from '../../core/rng.ts';
import { resolveControllerLinkRoleProfile } from '../../utils/companion_profiles.ts';
import { getTileDefAt, isInMapBounds } from '../../map/map_accessor.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import type { HusbandryProfile, HusbandryYieldDefinition } from '../../types/campaign/settlement.ts';
import {
  type AIComponent,
  type ActorComponent,
  ComponentType,
  type ControllerLinkComponent,
  type EquipmentComponent,
  type FactionComponent,
  type FighterComponent,
  type HusbandryComponent,
  type IdentityComponent,
  type InventoryComponent,
  type LifeCycleComponent,
  type MemoryComponent,
  type PositionComponent,
  type PreferencesComponent,
  type RenderableComponent,
  type TagsComponent,
  type TemplateComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import type {
  EggIncubationRecord,
  GestationOutcomeSnapshot,
  ParentOffspringSnapshot
} from '../../types/lifecycle.types.ts';
import { buildAnatomyEquipmentSlots } from '../inventory.system.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import { addHouseholdLivestock, addHouseholdMember } from '../social/household.system.ts';
import { addOrUpdateSocialBond } from '../social/social_graph.system.ts';
import { getTurnsPerDay } from '../world_clock.system.ts';
import { collectActiveLifeStageEffects, createLifeCycleComponentForActor } from './age_stage.system.ts';
import { recordGenealogyBirth } from './genealogy.system.ts';

const ADJACENT_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
  [0, 0]
];

const LIVESTOCK_TAGS: ReadonlyArray<string> = ['animal', 'beast', 'livestock', 'type:animal', 'creature:animal'];

const DEFAULT_FALLBACK_OFFSPRING_HP = 10;
const DEFAULT_FALLBACK_OFFSPRING_SPEED = 100;

/** Result of delivering a due gestation (either live newborn or incubating egg item). */
export interface DeliveryResult {
  readonly state: GameState;
  readonly delivered: boolean;
  readonly birthMode?: 'live' | 'egg' | undefined;
  readonly spawnedEntityId?: EntityId | undefined;
}

/** Result of hatching an incubating egg item entity into a living newborn actor. */
export interface EggHatchResult {
  readonly state: GameState;
  readonly hatched: boolean;
  readonly offspringEntityId?: EntityId | undefined;
}

/** Blended parental psychology/preference traits inherited by a newborn or pre-stamped onto an incubating egg. */
export interface BlendedOffspringPsychology {
  readonly facets: Readonly<Record<string, number>>;
  readonly values: Readonly<Record<string, number>>;
  readonly tagAffinities: Readonly<Record<string, number>>;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function deterministicVariance(range: number): number {
  if (range <= 0) return 0;
  return Math.floor(rng.getUniform() * (range * 2 + 1)) - range;
}

function collectProjectedTags(state: Readonly<GameState>, entityId: EntityId): ReadonlyArray<string> {
  const tagsComp = getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined;
  const stageProjection = collectActiveLifeStageEffects(state, entityId);
  const merged = new Set<string>(tagsComp?.tags ?? []);
  if (stageProjection) {
    for (const tag of stageProjection.grantedTags) {
      merged.add(tag);
    }
  }
  return [...merged];
}

function findBirthSpawnCoord(
  state: Readonly<GameState>,
  anchor: Readonly<PositionComponent>
): { readonly x: number; readonly y: number; readonly z: number } {
  const z = anchor.z ?? 0;
  for (const [dx, dy] of ADJACENT_OFFSETS) {
    const nx = anchor.x + dx;
    const ny = anchor.y + dy;
    if (!isInMapBounds(state.map, nx, ny, z)) continue;
    const tileDef = getTileDefAt(state, nx, ny, z);
    if (!tileDef?.walkable) continue;
    const occupants = getEntitiesAtPosition(state, nx, ny, z);
    const hasBlockingActor = occupants.some((id) => {
      const fighter = getComponent(state, id, ComponentType.Fighter) as FighterComponent | undefined;
      return fighter !== undefined && fighter.hp > 0;
    });
    if (!hasBlockingActor) {
      return { x: nx, y: ny, z };
    }
  }
  return { x: anchor.x, y: anchor.y, z };
}

function extractParentSurname(
  state: Readonly<GameState>,
  parentEntityIds: ReadonlyArray<EntityId>,
  householdId: string | undefined
): string | undefined {
  for (const parentId of parentEntityIds) {
    const identity = getComponent(state, parentId, ComponentType.Identity) as IdentityComponent | undefined;
    if (!identity?.name) continue;
    const parts = identity.name.trim().split(/\s+/);
    if (parts.length >= 2) {
      return parts[parts.length - 1];
    }
  }
  if (householdId !== undefined) {
    const hh = state.households?.[householdId];
    if (hh?.name) {
      const trimmed = hh.name
        .replace(/^(House|Clan|Family)\s+/i, '')
        .replace(/\s+(Household|Family|Estate|Homestead)$/i, '')
        .trim();
      if (trimmed.length > 0) return trimmed;
    }
  }
  return undefined;
}

/**
 * Deterministically blends parental `MemoryComponent.facets`, `MemoryComponent.values`, and
 * `PreferencesComponent.tagAffinities` with bounded `rng` variance (`OFFSPRING_FACET_MUTATION_RANGE`).
 *
 * @param state Current readonly GameState.
 * @param parentAId First parent EntityId.
 * @param parentBId Optional second parent EntityId.
 * @returns Blended facets, values, and tagAffinities records.
 */
export function blendOffspringPsychology(
  state: Readonly<GameState>,
  parentAId: EntityId,
  parentBId?: EntityId
): BlendedOffspringPsychology {
  const memA = getComponent(state, parentAId, ComponentType.Memory) as MemoryComponent | undefined;
  const memB =
    parentBId !== undefined
      ? (getComponent(state, parentBId, ComponentType.Memory) as MemoryComponent | undefined)
      : undefined;

  const facets: Record<string, number> = {};
  const facetKeys = new Set<string>([...Object.keys(memA?.facets ?? {}), ...Object.keys(memB?.facets ?? {})]);
  for (const key of facetKeys) {
    const valA = memA?.facets?.[key];
    const valB = memB?.facets?.[key];
    const base =
      valA !== undefined && valB !== undefined
        ? Math.round((valA + valB) / 2)
        : (valA ?? valB ?? DEFAULT_FACET_NEUTRAL);
    facets[key] = clamp(
      base + deterministicVariance(OFFSPRING_FACET_MUTATION_RANGE),
      FACET_EXTREME_LOW_THRESHOLD,
      FACET_EXTREME_HIGH_THRESHOLD
    );
  }

  const values: Record<string, number> = {};
  const valueKeys = new Set<string>([...Object.keys(memA?.values ?? {}), ...Object.keys(memB?.values ?? {})]);
  for (const key of valueKeys) {
    const valA = memA?.values?.[key];
    const valB = memB?.values?.[key];
    const base = valA !== undefined && valB !== undefined ? Math.round((valA + valB) / 2) : (valA ?? valB ?? 0);
    values[key] = clamp(
      base + deterministicVariance(OFFSPRING_FACET_MUTATION_RANGE),
      PERSONALITY_VALUE_MIN,
      PERSONALITY_VALUE_MAX
    );
  }

  const prefA = getComponent(state, parentAId, ComponentType.Preferences) as PreferencesComponent | undefined;
  const prefB =
    parentBId !== undefined
      ? (getComponent(state, parentBId, ComponentType.Preferences) as PreferencesComponent | undefined)
      : undefined;

  const tagAffinities: Record<string, number> = {};
  const prefKeys = new Set<string>([
    ...Object.keys(prefA?.tagAffinities ?? {}),
    ...Object.keys(prefB?.tagAffinities ?? {})
  ]);
  for (const key of prefKeys) {
    const valA = prefA?.tagAffinities[key];
    const valB = prefB?.tagAffinities[key];
    const base = valA !== undefined && valB !== undefined ? Math.round((valA + valB) / 2) : (valA ?? valB ?? 0);
    tagAffinities[key] = clamp(
      base + deterministicVariance(OFFSPRING_FACET_MUTATION_RANGE),
      PREFERENCE_MIN_AFFINITY,
      PREFERENCE_MAX_AFFINITY
    );
  }

  return { facets, values, tagAffinities };
}

/**
 * Spawns a physical carryable incubating egg item at `anchorPos` with pre-blended parental traits.
 * Shared by oviparous gestation delivery (`birthMode: 'egg'`) and immediate external spawning (`carrierSlot: 'external'`).
 *
 * @param state Current immutable GameState.
 * @param anchorPos Position where the egg item is deposited.
 * @param params Egg item ID, laid turn, incubation days, lineage, blended psychology, and optional household.
 * @returns Spawned egg entity ID and updated GameState, or `eggEntityId: undefined` if `eggItemId` does not exist.
 */
export function spawnIncubatingEggItem(
  state: GameState,
  anchorPos: Readonly<PositionComponent>,
  params: {
    readonly eggItemId: string;
    readonly laidTurn: number;
    readonly incubationDays: number;
    readonly parentEntityIds: ReadonlyArray<EntityId>;
    readonly outcome: Readonly<GestationOutcomeSnapshot>;
    readonly blended: Readonly<BlendedOffspringPsychology>;
    readonly householdId?: string | undefined;
  }
): { readonly state: GameState; readonly eggEntityId?: EntityId | undefined } {
  if (state.campaign.items[params.eggItemId] === undefined) {
    return { state };
  }

  const turnsPerDay = Math.max(1, getTurnsPerDay(state));
  const hatchTurn = params.laidTurn + Math.max(1, Math.round(params.incubationDays * turnsPerDay));
  const [spawnedState, eggEntityId] = spawnItem(state, params.eggItemId, anchorPos.x, anchorPos.y, anchorPos.z ?? 0);

  const eggIncubation: EggIncubationRecord = {
    laidTurn: params.laidTurn,
    hatchTurn,
    parentEntityIds: [...params.parentEntityIds],
    outcome: params.outcome,
    inheritedFacets: params.blended.facets,
    inheritedValues: params.blended.values,
    inheritedTagAffinities: params.blended.tagAffinities,
    ...(params.householdId !== undefined ? { householdId: params.householdId } : {})
  };

  const eggLifeCycle: LifeCycleComponent = {
    type: ComponentType.LifeCycle,
    birthTurn: params.laidTurn,
    stageTableId: params.outcome.stageTableId ?? 'ageless',
    currentStageId: 'egg',
    eggIncubation,
    lastSyncedTurn: params.laidTurn
  };

  return {
    state: addComponent(spawnedState, eggEntityId, eggLifeCycle),
    eggEntityId
  };
}

function formatSpeciesOrRaceToken(raw: string): string {
  return raw
    .split(/[_-]+/)
    .filter((w) => w.length > 0)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function extractShortNoun(rawName: string): string {
  const words = rawName.trim().split(/\s+/);
  return words[words.length - 1] ?? rawName;
}

function buildSynthesizedOffspringDisplayName(
  state: Readonly<GameState>,
  outcome: Readonly<GestationOutcomeSnapshot>,
  parentEntityIds: ReadonlyArray<EntityId>
): string {
  if (outcome.synthesisMode === 'blend_parents') {
    const cfg = outcome.blendConfig;
    if (cfg?.nameFormat === 'custom' && cfg.customName) {
      return cfg.customName;
    }
    const snaps = outcome.parentSnapshots ?? [];
    const nameA =
      snaps[0]?.displayName ??
      (parentEntityIds[0] !== undefined ? resolveEntityDisplayName(state, parentEntityIds[0], '') : '');
    const nameB =
      snaps[1]?.displayName ??
      (parentEntityIds[1] !== undefined ? resolveEntityDisplayName(state, parentEntityIds[1], '') : '');
    const tokenA = extractShortNoun(nameA || formatSpeciesOrRaceToken(snaps[0]?.speciesKey ?? 'Hybrid'));
    const tokenB = extractShortNoun(nameB || formatSpeciesOrRaceToken(snaps[1]?.speciesKey ?? 'Offspring'));
    if (tokenA.toLowerCase() === tokenB.toLowerCase()) {
      return tokenA;
    }
    return cfg?.nameFormat === 'carrier_first' ? `${tokenA}-${tokenB} Hybrid` : `${tokenA}-${tokenB}`;
  }
  if (outcome.raceId) {
    return formatSpeciesOrRaceToken(outcome.raceId);
  }
  if (outcome.speciesTag) {
    return formatSpeciesOrRaceToken(outcome.speciesTag);
  }
  return 'Offspring';
}

/**
 * Checks whether an {@link OffspringOutcomeEntry} / {@link GestationOutcomeSnapshot} can be delivered
 * either via a campaign template, a ruleset `raceId`, or dynamic `synthesisMode: 'blend_parents'`.
 */
export function canDeliverOffspringOutcome(
  state: Readonly<GameState>,
  outcome: Readonly<GestationOutcomeSnapshot>
): boolean {
  if (outcome.templateId !== undefined) {
    return state.campaign.entities[outcome.templateId] !== undefined;
  }
  if (outcome.synthesisMode === 'blend_parents') {
    return true;
  }
  return outcome.raceId !== undefined && outcome.raceId.length > 0;
}

function resolveLiveOrSnapshotHusbandryProfile(
  state: Readonly<GameState>,
  parentId: EntityId | undefined,
  snapshot: ParentOffspringSnapshot | undefined
): HusbandryProfile | undefined {
  if (parentId !== undefined) {
    const husb = getComponent(state, parentId, ComponentType.Husbandry) as HusbandryComponent | undefined;
    if (husb?.customProfile) return husb.customProfile;
    const tplComp = getComponent(state, parentId, ComponentType.Template) as TemplateComponent | undefined;
    const tplProfile = tplComp ? state.campaign.entities[tplComp.templateId]?.husbandryProfile : undefined;
    if (tplProfile) return tplProfile;
    const rulesetProfile = getActiveRuleset(state as GameState).resolveActorHusbandryProfile?.(state, parentId);
    if (rulesetProfile) return rulesetProfile;
  }
  return snapshot?.husbandryProfile;
}

function spawnSyntheticOffspringShell(
  state: GameState,
  outcome: Readonly<GestationOutcomeSnapshot>,
  parentEntityIds: ReadonlyArray<EntityId>,
  coord: Readonly<{ readonly x: number; readonly y: number; readonly z: number }>
): [GameState, EntityId] {
  const primaryParentId = parentEntityIds[0];
  const parentRender =
    primaryParentId !== undefined
      ? (getComponent(state, primaryParentId, ComponentType.Renderable) as RenderableComponent | undefined)
      : undefined;
  const parentActor =
    primaryParentId !== undefined
      ? (getComponent(state, primaryParentId, ComponentType.Actor) as ActorComponent | undefined)
      : undefined;
  const parentFighter =
    primaryParentId !== undefined
      ? (getComponent(state, primaryParentId, ComponentType.Fighter) as FighterComponent | undefined)
      : undefined;
  const parentAi =
    primaryParentId !== undefined
      ? (getComponent(state, primaryParentId, ComponentType.AI) as AIComponent | undefined)
      : undefined;
  const parentFaction =
    primaryParentId !== undefined
      ? (getComponent(state, primaryParentId, ComponentType.Faction) as FactionComponent | undefined)
      : undefined;
  const parentEquip =
    primaryParentId !== undefined
      ? (getComponent(state, primaryParentId, ComponentType.Equipment) as EquipmentComponent | undefined)
      : undefined;

  const displayName = buildSynthesizedOffspringDisplayName(state, outcome, parentEntityIds);
  const baseTags: string[] = ['actor'];
  if (outcome.speciesTag) {
    baseTags.push(`${TAG_PREFIX_SPECIES}${outcome.speciesTag}`);
  }
  if (outcome.synthesisMode === 'blend_parents') {
    baseTags.push(TAG_LIFECYCLE_HYBRID);
  }
  for (const tag of outcome.grantedTags) {
    if (!baseTags.includes(tag)) baseTags.push(tag);
  }

  const batched = withEcsBatch(state, (batch) => {
    const offspringId = batch.createEntity();
    batch.addComponent(offspringId, {
      type: ComponentType.Position,
      x: coord.x,
      y: coord.y,
      ...(coord.z !== 0 ? { z: coord.z } : {})
    });
    batch.addComponent(offspringId, {
      type: ComponentType.Renderable,
      glyph: parentRender?.glyph ?? displayName.charAt(0).toLowerCase(),
      fg: parentRender?.fg ?? '#f8fafc',
      bg: parentRender?.bg ?? 'transparent',
      ...(parentRender?.spriteId !== undefined ? { spriteId: parentRender.spriteId } : {})
    });
    batch.addComponent(offspringId, {
      type: ComponentType.Actor,
      speed: parentActor?.speed ?? DEFAULT_FALLBACK_OFFSPRING_SPEED
    });
    batch.addComponent(offspringId, {
      type: ComponentType.Fighter,
      maxHp: parentFighter?.maxHp ?? DEFAULT_FALLBACK_OFFSPRING_HP,
      hp: parentFighter?.maxHp ?? DEFAULT_FALLBACK_OFFSPRING_HP,
      attack: parentFighter?.attack ?? 1,
      defense: parentFighter?.defense ?? 0,
      xp: 0,
      level: 1,
      xpGiven: 0
    });
    batch.addComponent(offspringId, {
      type: ComponentType.Identity,
      name: displayName,
      mannerisms: []
    });
    batch.addComponent(offspringId, {
      type: ComponentType.Tags,
      tags: baseTags
    });
    batch.addComponent(offspringId, {
      type: ComponentType.Inventory,
      items: [],
      baseCapacity: 4
    });
    const inheritedSlots =
      parentEquip && parentEquip.slots.length > 0
        ? parentEquip.slots.map((slot) => ({
            id: slot.id,
            slotType: slot.slotType,
            equippedItem: null,
            ...(slot.limbGroupId !== undefined ? { limbGroupId: slot.limbGroupId } : {})
          }))
        : buildAnatomyEquipmentSlots('humanoid_biped', state.campaign);
    batch.addComponent(offspringId, {
      type: ComponentType.Equipment,
      slots: inheritedSlots
    });
    if (parentFaction) {
      batch.addComponent(offspringId, {
        type: ComponentType.Faction,
        factionId: parentFaction.factionId
      });
    }
    const pastureGrazerExists = state.campaign.ai['pasture_grazer'] !== undefined;
    if (parentAi) {
      batch.addComponent(offspringId, {
        type: ComponentType.AI,
        profileId: parentAi.profileId,
        ...(parentAi.aggroRadius !== undefined ? { aggroRadius: parentAi.aggroRadius } : {}),
        wanders: parentAi.wanders ?? true
      });
    } else if (pastureGrazerExists && (outcome.parentSnapshots ?? []).some((p) => p.husbandryProfile !== undefined)) {
      batch.addComponent(offspringId, {
        type: ComponentType.AI,
        profileId: 'pasture_grazer',
        wanders: true
      });
    }
    return offspringId;
  });

  return [batched.state, batched.result];
}

function spawnOffspringActorFromOutcome(
  state: GameState,
  outcome: Readonly<GestationOutcomeSnapshot>,
  parentEntityIds: ReadonlyArray<EntityId>,
  coord: Readonly<{ readonly x: number; readonly y: number; readonly z: number }>
): [GameState, EntityId] {
  if (outcome.templateId !== undefined && state.campaign.entities[outcome.templateId] !== undefined) {
    return spawnEntity(state, outcome.templateId, coord.x, coord.y, undefined, undefined, coord.z);
  }
  return spawnSyntheticOffspringShell(state, outcome, parentEntityIds, coord);
}

function applyParentBlendConsoleTraits(
  state: GameState,
  offspringId: EntityId,
  parentEntityIds: ReadonlyArray<EntityId>,
  outcome: Readonly<GestationOutcomeSnapshot>,
  birthTurn: number
): GameState {
  let nextState = state;
  const snapshots = outcome.parentSnapshots ?? [];
  const inheritSpeciesTags = outcome.blendConfig?.inheritSpeciesTags !== false;
  const inheritYields = outcome.blendConfig?.inheritYields !== false;

  // 1. Union species:* tags + lifecycle:hybrid onto TagsComponent
  const existingTags =
    (getComponent(nextState, offspringId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const tagSet = new Set<string>(existingTags);
  tagSet.add(TAG_LIFECYCLE_HYBRID);

  const parentProfiles: HusbandryProfile[] = [];
  for (let i = 0; i < Math.max(parentEntityIds.length, snapshots.length); i++) {
    const pid = parentEntityIds[i];
    const snap = (pid !== undefined ? snapshots.find((s) => s.entityId === pid) : undefined) ?? snapshots[i];
    if (inheritSpeciesTags) {
      if (pid !== undefined) {
        for (const t of collectProjectedTags(nextState, pid)) {
          if (t.startsWith(TAG_PREFIX_SPECIES) || LIVESTOCK_TAGS.includes(t)) {
            tagSet.add(t);
          }
        }
      }
      if (snap) {
        for (const t of snap.speciesTags) {
          tagSet.add(t);
        }
      }
    }
    const profile = resolveLiveOrSnapshotHusbandryProfile(nextState, pid, snap);
    if (profile) {
      parentProfiles.push(profile);
    }
  }

  nextState = addComponent(nextState, offspringId, {
    type: ComponentType.Tags,
    tags: [...tagSet]
  });

  // 2. Synthesize blended display name if spawned from an existing template or shell
  const blendedName = buildSynthesizedOffspringDisplayName(nextState, outcome, parentEntityIds);
  const existingIdentity = getComponent(nextState, offspringId, ComponentType.Identity) as
    IdentityComponent | undefined;
  nextState = addComponent(nextState, offspringId, {
    type: ComponentType.Identity,
    name: blendedName,
    ...(existingIdentity?.title !== undefined ? { title: existingIdentity.title } : {}),
    ...(existingIdentity?.role !== undefined ? { role: existingIdentity.role } : {}),
    mannerisms: existingIdentity?.mannerisms ?? [],
    ...(existingIdentity?.colorOverride !== undefined ? { colorOverride: existingIdentity.colorOverride } : {})
  });

  // 3. Union HusbandryComponent yields & feedTags via persisted customProfile
  if (inheritYields && parentProfiles.length > 0) {
    const yieldByVerb = new Map<string, HusbandryYieldDefinition>();
    const feedTagSet = new Set<string>();
    let intervalSum = 0;
    let forageSum = 0;

    for (const prof of parentProfiles) {
      for (const ft of prof.feedTags) feedTagSet.add(ft);
      intervalSum += prof.feedIntervalTurns;
      forageSum += prof.forageConsumptionPerDay;
      for (const y of prof.yields) {
        if (!yieldByVerb.has(y.verb)) {
          yieldByVerb.set(y.verb, y);
        }
      }
    }

    const blendedYields = [...yieldByVerb.values()];
    const primarySpeciesTag = parentProfiles[0]!.speciesTag;
    const blendedProfile: HusbandryProfile = {
      speciesTag: primarySpeciesTag,
      feedTags: feedTagSet.size > 0 ? [...feedTagSet] : ['feed:livestock'],
      feedIntervalTurns: Math.max(1, Math.round(intervalSum / parentProfiles.length)),
      forageConsumptionPerDay: Math.max(1, Math.round(forageSum / parentProfiles.length)),
      yields: blendedYields
    };

    const lastYieldTurnByVerb: Record<string, number> = {};
    const readyYieldByVerb: Record<string, boolean> = {};
    for (const y of blendedYields) {
      lastYieldTurnByVerb[y.verb] = birthTurn;
      readyYieldByVerb[y.verb] = false;
    }

    nextState = addComponent(nextState, offspringId, {
      type: ComponentType.Husbandry,
      speciesTag: blendedProfile.speciesTag,
      lastFedTurn: birthTurn,
      isFed: true,
      quality: 1.0,
      lastYieldTurnByVerb,
      readyYieldByVerb,
      lastUpdatedTurn: birthTurn,
      customProfile: blendedProfile
    });
  }

  return nextState;
}

function finalizeNewbornOffspring(
  state: GameState,
  offspringId: EntityId,
  parentEntityIds: ReadonlyArray<EntityId>,
  outcome: Readonly<GestationOutcomeSnapshot>,
  blended: Readonly<BlendedOffspringPsychology>,
  householdId: string | undefined,
  birthTurn: number
): GameState {
  let nextState = state;

  // 1. Attach newborn LifeCycleComponent starting at birthTurn (age 0 = earliest juvenile stage) with rolled gender
  const templateStageTable =
    outcome.templateId !== undefined
      ? nextState.campaign.entities[outcome.templateId]?.lifeCycle?.stageTableId
      : undefined;
  const stageTableId =
    outcome.stageTableId ??
    outcome.raceId ??
    outcome.speciesTag ??
    templateStageTable ??
    outcome.parentSnapshots?.[0]?.stageTableId ??
    DEFAULT_HUMANOID_STAGE_TABLE_ID;
  const newbornLifeCycle = createLifeCycleComponentForActor(nextState, stageTableId, {
    birthTurn,
    initialAgeDays: 0,
    ...(outcome.offspringGenderDistribution !== undefined
      ? { genderDistribution: outcome.offspringGenderDistribution }
      : {})
  });
  nextState = addComponent(nextState, offspringId, newbornLifeCycle);

  // 2. Apply semantic species & outcome granted tags
  const existingTags =
    (getComponent(nextState, offspringId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const tagSet = new Set<string>(existingTags);
  if (outcome.speciesTag) {
    tagSet.add(`${TAG_PREFIX_SPECIES}${outcome.speciesTag}`);
  }
  for (const tag of outcome.grantedTags) {
    tagSet.add(tag);
  }
  nextState = addComponent(nextState, offspringId, {
    type: ComponentType.Tags,
    tags: [...tagSet]
  });

  // 2b. Apply Tier-1 parent-blended traits when synthesisMode === 'blend_parents'
  if (outcome.synthesisMode === 'blend_parents') {
    nextState = applyParentBlendConsoleTraits(nextState, offspringId, parentEntityIds, outcome, birthTurn);
  }

  // 3. Inherit household / parental surname onto non-livestock newborn IdentityComponent
  const offspringTags = collectProjectedTags(nextState, offspringId);
  const isLivestock = offspringTags.some((t) => LIVESTOCK_TAGS.includes(t));
  if (!isLivestock && outcome.synthesisMode !== 'blend_parents') {
    const surname = extractParentSurname(nextState, parentEntityIds, householdId);
    if (surname !== undefined) {
      const existingIdentity = getComponent(nextState, offspringId, ComponentType.Identity) as
        IdentityComponent | undefined;
      if (existingIdentity === undefined) {
        const baseName = resolveEntityDisplayName(nextState, offspringId, 'Child');
        nextState = addComponent(nextState, offspringId, {
          type: ComponentType.Identity,
          name: `${baseName} ${surname}`,
          mannerisms: []
        });
      } else if (!existingIdentity.name.includes(' ')) {
        nextState = addComponent(nextState, offspringId, {
          ...existingIdentity,
          name: `${existingIdentity.name} ${surname}`
        });
      }
    }
  }

  // 4. Apply blended parental facets & values onto MemoryComponent
  const baseMem =
    (getComponent(nextState, offspringId, ComponentType.Memory) as MemoryComponent | undefined) ??
    createDefaultMemoryComponent();
  nextState = addComponent(nextState, offspringId, {
    ...baseMem,
    facets: { ...(baseMem.facets ?? {}), ...blended.facets },
    values: { ...(baseMem.values ?? {}), ...blended.values }
  });

  // 5. Apply blended tag affinities onto PreferencesComponent
  const existingPref = getComponent(nextState, offspringId, ComponentType.Preferences) as
    PreferencesComponent | undefined;
  nextState = addComponent(nextState, offspringId, {
    type: ComponentType.Preferences,
    tagAffinities: { ...(existingPref?.tagAffinities ?? {}), ...blended.tagAffinities },
    tabooTags: existingPref?.tabooTags ?? [],
    ...(existingPref?.attractionTags !== undefined ? { attractionTags: existingPref.attractionTags } : {}),
    ...(existingPref?.excludedAttractionTags !== undefined
      ? { excludedAttractionTags: existingPref.excludedAttractionTags }
      : {})
  });

  // 6. Inherit primary parent's Faction if newborn lacks one
  const primaryParentId = parentEntityIds[0];
  if (primaryParentId !== undefined && getComponent(nextState, offspringId, ComponentType.Faction) === undefined) {
    const parentFaction = getComponent(nextState, primaryParentId, ComponentType.Faction) as
      FactionComponent | undefined;
    if (parentFaction !== undefined) {
      nextState = addComponent(nextState, offspringId, {
        type: ComponentType.Faction,
        factionId: parentFaction.factionId
      });
    }
  }

  // 7. Delegate Cartridge offspring synthesis (e.g. D&D 3.5e raceId + blend_parents + applyCreatureTemplate)
  const ruleset = getActiveRuleset(nextState);
  if (ruleset.onOffspringSynthesized) {
    nextState = ruleset.onOffspringSynthesized(nextState, offspringId, {
      parentEntityIds,
      outcome
    });
  }

  // 8. Wire reciprocal parent / child kinship bonds
  for (const parentId of parentEntityIds) {
    if (!nextState.entities.includes(parentId)) continue;
    nextState = addOrUpdateSocialBond(nextState, parentId, offspringId, {
      bondKind: 'child',
      strength: OFFSPRING_KIN_BOND_STRENGTH,
      roleTags: [BOND_ROLE_TAG_POLARITY_POSITIVE, BOND_ROLE_TAG_KIN, BOND_ROLE_TAG_OFFSPRING]
    });
    nextState = addOrUpdateSocialBond(nextState, offspringId, parentId, {
      bondKind: 'parent',
      strength: OFFSPRING_KIN_BOND_STRENGTH,
      roleTags: [BOND_ROLE_TAG_POLARITY_POSITIVE, BOND_ROLE_TAG_KIN, BOND_ROLE_TAG_PARENT]
    });
  }

  // 9. Enroll offspring into household (as livestock if beast, else member)
  const finalTags = collectProjectedTags(nextState, offspringId);
  const enrollAsLivestock = finalTags.some((t) => LIVESTOCK_TAGS.includes(t));
  if (householdId !== undefined) {
    nextState = enrollAsLivestock
      ? addHouseholdLivestock(nextState, householdId, offspringId)
      : addHouseholdMember(nextState, householdId, offspringId);
  }

  // 9b. Auto-enroll pasture livestock into the carrier parent's PastureZone (without circular pasture.system import)
  if (primaryParentId !== undefined) {
    const carrierLink = getComponent(nextState, primaryParentId, ComponentType.ControllerLink) as
      ControllerLinkComponent | undefined;
    const zoneId = carrierLink?.assignedZoneId;
    const pasture = zoneId !== undefined ? nextState.colonyState?.pastures[zoneId] : undefined;
    if (
      carrierLink &&
      zoneId !== undefined &&
      pasture !== undefined &&
      (enrollAsLivestock || resolveControllerLinkRoleProfile(carrierLink.role).autoEnrollsOffspringInPasture)
    ) {
      const livestockProfile = resolveControllerLinkRoleProfile('livestock');
      nextState = addComponent(nextState, offspringId, {
        type: ComponentType.ControllerLink,
        controllerEntityId: carrierLink.controllerEntityId,
        tags: [...livestockProfile.defaultTags],
        role: 'livestock',
        assignedZoneId: zoneId,
        stance: livestockProfile.defaultStance,
        followsAcrossAreas: livestockProfile.defaultFollowsAcrossAreas
      });
      const offspringHusb = getComponent(nextState, offspringId, ComponentType.Husbandry) as
        HusbandryComponent | undefined;
      if (offspringHusb) {
        nextState = addComponent(nextState, offspringId, {
          ...offspringHusb,
          pastureId: zoneId
        });
      }
      if (!pasture.assignedEntityIds.includes(offspringId) && nextState.colonyState) {
        nextState = {
          ...nextState,
          colonyState: {
            ...nextState.colonyState,
            pastures: {
              ...nextState.colonyState.pastures,
              [zoneId]: {
                ...pasture,
                assignedEntityIds: [...pasture.assignedEntityIds, offspringId]
              }
            }
          }
        };
      }
    }
  }

  // 10. Append immutable biological parentage record to GameState.genealogy (after Cartridge synthesis)
  const speciesKey = outcome.speciesTag ?? outcome.raceId ?? stageTableId;
  nextState = recordGenealogyBirth(nextState, offspringId, parentEntityIds, {
    birthTurn,
    speciesKey,
    ...(outcome.raceId !== undefined ? { raceId: outcome.raceId } : {}),
    ...(outcome.grantedTags.length > 0 ? { extraBloodlineTags: outcome.grantedTags } : {}),
    ...(outcome.parentSnapshots !== undefined ? { parentFallbackSnapshots: outcome.parentSnapshots } : {})
  });

  return nextState;
}

/**
 * Resolves a due `GestationRecord` on `carrierId` at `targetTurn`:
 * - Validates target egg item / offspring outcome BEFORE clearing gestation so missing content never erases a pregnancy.
 * - `'live'`: spawns newborn adjacent to carrier (from template, `raceId`, or `blend_parents`), blends parental psychology,
 *   calls `onOffspringSynthesized`, wires `parent`/`child` bonds, auto-enrolls pasture/household, and updates `genealogy`.
 * - `'egg'`: lays a physical carryable `ItemComponent` egg carrying `LifeCycleComponent.eggIncubation`.
 *
 * @param state Current immutable GameState.
 * @param carrierId Carrying parent EntityId.
 * @param targetTurn Monotonic target global turn.
 * @returns Structured `DeliveryResult`.
 */
export function deliverDueGestation(state: GameState, carrierId: EntityId, targetTurn: number): DeliveryResult {
  const lifeCycle = getComponent(state, carrierId, ComponentType.LifeCycle) as LifeCycleComponent | undefined;
  const gestation = lifeCycle?.gestation;
  if (!lifeCycle || !gestation) return { state, delivered: false };
  if (getComponent(state, carrierId, ComponentType.Death) !== undefined) return { state, delivered: false };
  if (targetTurn < gestation.dueTurn) return { state, delivered: false };

  const carrierPos = getComponent(state, carrierId, ComponentType.Position) as PositionComponent | undefined;
  if (!carrierPos) return { state, delivered: false };

  // Validate target egg item / offspring outcome BEFORE clearing gestation from the carrier
  const eggItemId = gestation.eggItemId ?? 'fertilized_egg';
  if (gestation.birthMode === 'egg') {
    if (state.campaign.items[eggItemId] === undefined) {
      return { state, delivered: false };
    }
  } else if (!canDeliverOffspringOutcome(state, gestation.outcome)) {
    return { state, delivered: false };
  }

  // Clear gestation from carrier's LifeCycleComponent cleanly (`exactOptionalPropertyTypes`)
  const clearedLifeCycle: LifeCycleComponent = {
    type: ComponentType.LifeCycle,
    birthTurn: lifeCycle.birthTurn,
    stageTableId: lifeCycle.stageTableId,
    currentStageId: lifeCycle.currentStageId,
    ...(lifeCycle.genderId !== undefined ? { genderId: lifeCycle.genderId } : {}),
    ...(lifeCycle.lifespanDays !== undefined ? { lifespanDays: lifeCycle.lifespanDays } : {}),
    ...(lifeCycle.agingPenaltiesLockedAtStageId !== undefined
      ? { agingPenaltiesLockedAtStageId: lifeCycle.agingPenaltiesLockedAtStageId }
      : {}),
    ...(lifeCycle.eggIncubation !== undefined ? { eggIncubation: lifeCycle.eggIncubation } : {}),
    lastSyncedTurn: targetTurn
  };

  let nextState = addComponent(state, carrierId, clearedLifeCycle);
  const parentEntityIds: EntityId[] =
    gestation.partnerEntityId !== undefined ? [carrierId, gestation.partnerEntityId] : [carrierId];
  const blended = blendOffspringPsychology(nextState, carrierId, gestation.partnerEntityId);
  const carrierName = resolveEntityDisplayName(nextState, carrierId, 'A parent');

  if (gestation.birthMode === 'egg') {
    const eggRes = spawnIncubatingEggItem(nextState, carrierPos, {
      eggItemId,
      laidTurn: gestation.dueTurn,
      incubationDays: gestation.incubationDays ?? DEFAULT_EGG_INCUBATION_DAYS,
      parentEntityIds,
      outcome: gestation.outcome,
      blended,
      ...(gestation.householdId !== undefined ? { householdId: gestation.householdId } : {})
    });
    if (eggRes.eggEntityId === undefined) {
      return { state, delivered: false };
    }
    nextState = addMessage(eggRes.state, `${carrierName} lays a warm fertilized egg.`, MessageLogCategory.Flavor);
    return {
      state: nextState,
      delivered: true,
      birthMode: 'egg',
      spawnedEntityId: eggRes.eggEntityId
    };
  }

  const coord = findBirthSpawnCoord(nextState, carrierPos);
  const [spawnedState, offspringId] = spawnOffspringActorFromOutcome(
    nextState,
    gestation.outcome,
    parentEntityIds,
    coord
  );
  nextState = finalizeNewbornOffspring(
    spawnedState,
    offspringId,
    parentEntityIds,
    gestation.outcome,
    blended,
    gestation.householdId,
    gestation.dueTurn
  );

  const newbornName = resolveEntityDisplayName(nextState, offspringId, 'a newborn');
  nextState = addMessage(nextState, `${carrierName} gives birth to ${newbornName}!`, MessageLogCategory.Flavor);

  return {
    state: nextState,
    delivered: true,
    birthMode: 'live',
    spawnedEntityId: offspringId
  };
}

/**
 * Hatches a carryable or floor-placed incubating egg `ItemComponent` entity into a living newborn actor.
 * Removes the hatched egg from the world (and from `carrierActorId`'s inventory if carried).
 *
 * @param state Current immutable GameState.
 * @param eggEntityId Incubating egg item EntityId.
 * @param carrierActorId Optional actor carrying the egg inside `InventoryComponent.items`.
 * @returns Structured `EggHatchResult`.
 */
export function hatchIncubatingEgg(state: GameState, eggEntityId: EntityId, carrierActorId?: EntityId): EggHatchResult {
  const lifeCycle = getComponent(state, eggEntityId, ComponentType.LifeCycle) as LifeCycleComponent | undefined;
  const eggIncubation = lifeCycle?.eggIncubation;
  if (!eggIncubation) return { state, hatched: false };

  if (!canDeliverOffspringOutcome(state, eggIncubation.outcome)) {
    return { state, hatched: false };
  }

  const eggPos = getComponent(state, eggEntityId, ComponentType.Position) as PositionComponent | undefined;
  const carrierPos =
    carrierActorId !== undefined
      ? (getComponent(state, carrierActorId, ComponentType.Position) as PositionComponent | undefined)
      : undefined;
  const anchorPos = eggPos ?? carrierPos;
  if (!anchorPos) return { state, hatched: false };

  const spawnCoord = findBirthSpawnCoord(state, anchorPos);
  const [spawnedState, offspringId] = spawnOffspringActorFromOutcome(
    state,
    eggIncubation.outcome,
    eggIncubation.parentEntityIds,
    spawnCoord
  );

  const blended: BlendedOffspringPsychology = {
    facets: eggIncubation.inheritedFacets ?? {},
    values: eggIncubation.inheritedValues ?? {},
    tagAffinities: eggIncubation.inheritedTagAffinities ?? {}
  };

  let nextState = finalizeNewbornOffspring(
    spawnedState,
    offspringId,
    eggIncubation.parentEntityIds,
    eggIncubation.outcome,
    blended,
    eggIncubation.householdId,
    eggIncubation.hatchTurn
  );

  if (carrierActorId !== undefined) {
    const inv = getComponent(nextState, carrierActorId, ComponentType.Inventory) as InventoryComponent | undefined;
    if (inv && inv.items.includes(eggEntityId)) {
      nextState = addComponent(nextState, carrierActorId, {
        ...inv,
        items: inv.items.filter((id) => id !== eggEntityId)
      });
    }
  }

  nextState = removeEntity(nextState, eggEntityId);

  const hatchlingName = resolveEntityDisplayName(nextState, offspringId, 'A hatchling');
  nextState = addMessage(
    nextState,
    `An incubating egg cracks open — ${hatchlingName} hatches!`,
    MessageLogCategory.Flavor
  );

  return {
    state: nextState,
    hatched: true,
    offspringEntityId: offspringId
  };
}

/**
 * Checks an actor's `InventoryComponent` for any carried incubating egg items whose `hatchTurn <= targetTurn`
 * and hatches them adjacent to the carrier.
 *
 * @param state Current immutable GameState.
 * @param actorId Carrier actor EntityId.
 * @param targetTurn Monotonic target global turn.
 * @returns Updated GameState.
 */
export function hatchCarriedIncubatingEggs(state: GameState, actorId: EntityId, targetTurn: number): GameState {
  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (!inv || inv.items.length === 0) return state;

  let nextState = state;
  for (const itemId of [...inv.items]) {
    const eggLc = getComponent(nextState, itemId, ComponentType.LifeCycle) as LifeCycleComponent | undefined;
    if (!eggLc?.eggIncubation) continue;
    if (targetTurn < eggLc.eggIncubation.hatchTurn) continue;
    const res = hatchIncubatingEgg(nextState, itemId, actorId);
    nextState = res.state;
  }
  return nextState;
}

/**
 * Scans all positioned incubating egg item entities in the active area and hatches any whose `hatchTurn <= targetTurn`.
 *
 * @param state Current immutable GameState.
 * @param targetTurn Monotonic target global turn.
 * @returns Updated GameState.
 */
export function advanceAreaIncubatingEggs(state: GameState, targetTurn: number): GameState {
  let nextState = state;
  const candidateIds = [...nextState.entities];
  for (const entityId of candidateIds) {
    const eggLc = getComponent(nextState, entityId, ComponentType.LifeCycle) as LifeCycleComponent | undefined;
    if (!eggLc?.eggIncubation) continue;
    if (targetTurn < eggLc.eggIncubation.hatchTurn) continue;
    if (getComponent(nextState, entityId, ComponentType.Position) === undefined) continue;
    const res = hatchIncubatingEgg(nextState, entityId);
    nextState = res.state;
  }
  return nextState;
}
