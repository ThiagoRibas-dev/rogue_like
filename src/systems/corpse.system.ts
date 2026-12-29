import { CONSOLE_CREATURE_TYPE_TAG, CONSOLE_SUBTYPE_TAG } from '../constants/protocol_keys.constants.ts';
import { addComponent, createEntity, getComponent, isPlayerEntity, removeEntity } from '../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../core/ecs/ecs_display.ts';
import { getEntitiesAtPosition } from '../core/ecs/ecs_spatial.ts';
import {
  ComponentType,
  type CorpseComponent,
  type CorpseHarvestYieldOverride,
  type InventoryComponent,
  type ItemComponent,
  type PositionComponent,
  type RulesetDataComponent,
  type TagsComponent,
  type TemplateComponent,
  toItemInstanceId
} from '../types/components.types.ts';
import { getActiveRuleset } from '../rulesets/registry.ts';
import type { CorpseDecayValue, CorpseHarvestYieldRule } from '../types/campaign/meta.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import { resolveFieldBehaviorProfile } from '../utils/field_profiles.ts';
import { reportActorActionBlocked } from './feedback.system.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';

/** Default number of global turns before a dropped physical corpse rots away (`300` turns = 30 minutes). */
export const DEFAULT_CORPSE_DECAY_TURNS = 300;

/** Canonical harvestable corpse tags (`pelt`, `venom_gland`, `reagent`, `bounty_trophy`, `zombie_husk`). */
export type HarvestableCorpseTag = 'pelt' | 'venom_gland' | 'reagent' | 'bounty_trophy' | 'zombie_husk';

/** Creature tags that leave no corporeal corpse behind (e.g. incorporeal or elemental energy dissipation). */
const INCORPOREAL_TAGS: ReadonlySet<string> = new Set([
  'incorporeal',
  'no_corpse',
  'summoned',
  'elemental',
  CONSOLE_CREATURE_TYPE_TAG.Elemental,
  CONSOLE_SUBTYPE_TAG.Incorporeal
]);

function collectVictimSemanticTags(state: Readonly<GameState>, victimId: EntityId): ReadonlyArray<string> {
  const tagsComp = getComponent(state, victimId, ComponentType.Tags) as TagsComponent | undefined;
  const rulesetComp = getComponent(state, victimId, ComponentType.RulesetData) as RulesetDataComponent | undefined;
  const creatureType =
    typeof rulesetComp?.payload?.['creatureType'] === 'string'
      ? (rulesetComp.payload['creatureType'] as string)
      : undefined;
  const subtypes = Array.isArray(rulesetComp?.payload?.['subtypes'])
    ? (rulesetComp.payload['subtypes'] as ReadonlyArray<unknown>).filter((s): s is string => typeof s === 'string')
    : [];
  const combined = new Set<string>(tagsComp?.tags ?? []);
  if (creatureType) {
    combined.add(creatureType);
    combined.add(`type:${creatureType}`);
  }
  for (const sub of subtypes) {
    combined.add(sub);
    combined.add(`subtype:${sub}`);
  }
  return Array.from(combined);
}

/** Default tag-driven corpse harvest yield rules (zero hardcoded `creatureType` checks in Tier 1). */
const DEFAULT_CORPSE_HARVEST_RULES: ReadonlyArray<CorpseHarvestYieldRule> = [
  {
    id: 'default_zombie_husk',
    matchTagsAny: ['*'],
    excludeTagsAny: ['undead', 'type:undead', 'construct', 'type:construct', 'elemental', 'type:elemental'],
    yieldTag: 'zombie_husk',
    count: 1
  },
  {
    id: 'default_pelt',
    matchTagsAny: ['animal', 'type:animal', 'magical_beast', 'type:magical_beast', 'furred'],
    yieldTag: 'pelt',
    count: 1
  },
  {
    id: 'default_venom_gland',
    matchTagsAny: ['vermin', 'type:vermin', 'poisonous', 'venomous'],
    yieldTag: 'venom_gland',
    count: 1
  },
  {
    id: 'default_reagent',
    matchTagsAny: [
      'aberration',
      'type:aberration',
      'dragon',
      'type:dragon',
      'outsider',
      'type:outsider',
      'fey',
      'type:fey'
    ],
    yieldTag: 'reagent',
    count: 1
  }
];

function applyCorpseHarvestRules(
  rules: ReadonlyArray<CorpseHarvestYieldRule>,
  semanticTags: ReadonlyArray<string>,
  harvestable: Set<string>
): void {
  for (const rule of rules) {
    if (rule.excludeTagsAny?.some((t) => semanticTags.includes(t))) continue;
    const matches = rule.matchTagsAny.includes('*') || rule.matchTagsAny.some((t) => semanticTags.includes(t));
    if (matches) {
      harvestable.add(rule.yieldTag);
    }
  }
}

/**
 * Derives the harvestable tags for a slain creature strictly from its semantic tags,
 * `DEFAULT_CORPSE_HARVEST_RULES`, and optional campaign `rules.corpse.harvestYieldRules`.
 *
 * @param state Current GameState.
 * @param victimId Slain entity ID.
 * @returns Array of harvestable tag strings.
 */
export function deriveHarvestableCorpseTags(state: Readonly<GameState>, victimId: EntityId): ReadonlyArray<string> {
  const semanticTags = collectVictimSemanticTags(state, victimId);
  const harvestable = new Set<string>(['bounty_trophy']);
  applyCorpseHarvestRules(DEFAULT_CORPSE_HARVEST_RULES, semanticTags, harvestable);

  const customRules = state.campaign.rules.corpse?.harvestYieldRules;
  if (customRules && customRules.length > 0) {
    applyCorpseHarvestRules(customRules, semanticTags, harvestable);
  }

  return Array.from(harvestable);
}

/** Options passed to `resolveCorpseDecayTurns` & `spawnCorpseForSlainEntity` (`M221A`). */
export interface SpawnCorpseOptions {
  readonly decayTurns?: CorpseDecayValue | undefined;
  readonly isArchivedNotable?: boolean | undefined;
}

function decayValueToTurns(value: CorpseDecayValue): number {
  return value === 'never' ? Number.MAX_SAFE_INTEGER : Math.max(1, value);
}

/**
 * Resolves corpse decay duration (in global turns) for `victimId` across 7 ascending specificity layers:
 * `default` < `notable/archived` < `creatureType` < `subtype/tag` < `appliedTemplate` < `entityTemplate` < `decayOverrideRules` < `suppressDecayTagsAny` / explicit override (`M221A`).
 *
 * @param state Readonly GameState.
 * @param victimId Slain entity ID.
 * @param options Optional archival notability flag and explicit override.
 * @returns Effective decay duration in turns (`Number.MAX_SAFE_INTEGER` when `'never'` / decay suppressed).
 */
export function resolveCorpseDecayTurns(
  state: Readonly<GameState>,
  victimId: EntityId,
  options?: {
    readonly isArchivedNotable?: boolean | undefined;
    readonly explicitDecayTurns?: CorpseDecayValue | undefined;
  }
): number {
  const corpseRules = state.campaign.rules.corpse;
  const rulesetComp = getComponent(state, victimId, ComponentType.RulesetData) as RulesetDataComponent | undefined;
  const payload = rulesetComp?.payload;
  const creatureType = typeof payload?.['creatureType'] === 'string' ? (payload['creatureType'] as string) : undefined;
  const subtypes = Array.isArray(payload?.['subtypes'])
    ? (payload['subtypes'] as ReadonlyArray<unknown>).filter((s): s is string => typeof s === 'string')
    : [];
  const rawApplied = Array.isArray(payload?.['appliedTemplateIds'])
    ? payload['appliedTemplateIds']
    : Array.isArray(payload?.['appliedTemplates'])
      ? payload['appliedTemplates']
      : [];
  const appliedTemplates = (rawApplied as ReadonlyArray<unknown>).filter((t): t is string => typeof t === 'string');

  const templateComp = getComponent(state, victimId, ComponentType.Template) as TemplateComponent | undefined;
  const entityTemplateId = templateComp?.templateId;
  const entityTemplate = entityTemplateId ? state.campaign.entities[entityTemplateId] : undefined;
  const semanticTags = collectVictimSemanticTags(state, victimId);

  // Layer 0: campaign default
  let effective = corpseRules?.defaultDecayTurns ?? DEFAULT_CORPSE_DECAY_TURNS;

  // Layer 1: archived / notable actor
  if (options?.isArchivedNotable === true && corpseRules?.notableActorDecayTurns !== undefined) {
    effective = decayValueToTurns(corpseRules.notableActorDecayTurns);
  }

  // Layer 2: creatureType
  if (creatureType && corpseRules?.decayTurnsByCreatureType?.[creatureType] !== undefined) {
    effective = decayValueToTurns(corpseRules.decayTurnsByCreatureType[creatureType]!);
  }

  // Layer 3: subtype & semantic tag
  for (const sub of subtypes) {
    if (corpseRules?.decayTurnsBySubtype?.[sub] !== undefined) {
      effective = decayValueToTurns(corpseRules.decayTurnsBySubtype[sub]!);
    }
  }
  for (const tag of semanticTags) {
    if (corpseRules?.decayTurnsByTag?.[tag] !== undefined) {
      effective = decayValueToTurns(corpseRules.decayTurnsByTag[tag]!);
    }
  }

  // Layer 4: appliedTemplateIds
  for (const tpl of appliedTemplates) {
    if (corpseRules?.decayTurnsByAppliedTemplate?.[tpl] !== undefined) {
      effective = decayValueToTurns(corpseRules.decayTurnsByAppliedTemplate[tpl]!);
    }
  }

  // Layer 5: entity template ID map & inline EntityTemplate.corpseDecayTurns
  if (entityTemplateId && corpseRules?.decayTurnsByEntityTemplateId?.[entityTemplateId] !== undefined) {
    effective = decayValueToTurns(corpseRules.decayTurnsByEntityTemplateId[entityTemplateId]!);
  }
  if (entityTemplate?.corpseDecayTurns !== undefined) {
    effective = decayValueToTurns(entityTemplate.corpseDecayTurns);
  }

  // Layer 5b: priority-ordered declarative override rules
  if (corpseRules?.decayOverrideRules && corpseRules.decayOverrideRules.length > 0) {
    const sorted = [...corpseRules.decayOverrideRules].sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));
    for (const rule of sorted) {
      if (
        rule.matchArchivedNotable !== undefined &&
        rule.matchArchivedNotable !== Boolean(options?.isArchivedNotable)
      ) {
        continue;
      }
      if (rule.matchCreatureTypesAny && (!creatureType || !rule.matchCreatureTypesAny.includes(creatureType))) {
        continue;
      }
      if (rule.matchSubtypesAny && !rule.matchSubtypesAny.some((s) => subtypes.includes(s))) {
        continue;
      }
      if (rule.matchAppliedTemplatesAny && !rule.matchAppliedTemplatesAny.some((t) => appliedTemplates.includes(t))) {
        continue;
      }
      if (
        rule.matchEntityTemplateIdsAny &&
        (!entityTemplateId || !rule.matchEntityTemplateIdsAny.includes(entityTemplateId))
      ) {
        continue;
      }
      if (rule.matchTagsAny && !rule.matchTagsAny.some((t) => semanticTags.includes(t))) {
        continue;
      }
      effective = decayValueToTurns(rule.decayTurns);
    }
  }

  // Layer 6: decay-suppression tags & explicit caller override
  if (
    semanticTags.includes('corpse:no_decay') ||
    corpseRules?.suppressDecayTagsAny?.some((t) => semanticTags.includes(t))
  ) {
    effective = Number.MAX_SAFE_INTEGER;
  }
  if (options?.explicitDecayTurns !== undefined) {
    effective = decayValueToTurns(options.explicitDecayTurns);
  }

  return effective;
}

/**
 * Spawns a world-owned decaying corpse entity carrying `ComponentType.Corpse` at `(x, y)` when
 * a corporeal creature (`victimId`) dies, honoring 7-layer priority decay overrides and `suppressCorpseTagsAny`.
 *
 * @param state Current immutable GameState.
 * @param victimId Slain entity ID.
 * @param x Death tile X coordinate.
 * @param y Death tile Y coordinate.
 * @param decayTurnsOrOptions Optional custom decay duration or `SpawnCorpseOptions` (`isArchivedNotable`).
 * @returns Updated GameState and optional spawned `corpseEntityId`.
 */
export function spawnCorpseForSlainEntity(
  state: GameState,
  victimId: EntityId,
  x: number,
  y: number,
  decayTurnsOrOptions?: number | SpawnCorpseOptions
): { readonly state: GameState; readonly corpseEntityId?: EntityId | undefined } {
  const corpseRules = state.campaign.rules.corpse;
  const explicitDecayTurns =
    typeof decayTurnsOrOptions === 'number' ? decayTurnsOrOptions : decayTurnsOrOptions?.decayTurns;
  const isArchivedNotable =
    typeof decayTurnsOrOptions === 'object' ? decayTurnsOrOptions?.isArchivedNotable : undefined;
  const effectiveDecayTurns = resolveCorpseDecayTurns(state, victimId, {
    ...(isArchivedNotable !== undefined ? { isArchivedNotable } : {}),
    ...(explicitDecayTurns !== undefined ? { explicitDecayTurns } : {})
  });

  const semanticTags = collectVictimSemanticTags(state, victimId);
  if (semanticTags.some((t) => INCORPOREAL_TAGS.has(t))) {
    return { state };
  }
  if (corpseRules?.suppressCorpseTagsAny?.some((t) => semanticTags.includes(t))) {
    return { state };
  }

  const rulesetComp = getComponent(state, victimId, ComponentType.RulesetData) as RulesetDataComponent | undefined;
  const creatureType =
    typeof rulesetComp?.payload?.['creatureType'] === 'string'
      ? (rulesetComp.payload['creatureType'] as string)
      : undefined;
  const sourceRaceId =
    typeof rulesetComp?.payload?.['raceId'] === 'string' ? (rulesetComp.payload['raceId'] as string) : undefined;
  const templateComp = getComponent(state, victimId, ComponentType.Template) as TemplateComponent | undefined;
  const sourceTemplateId = templateComp?.templateId ?? sourceRaceId ?? 'unknown_creature';
  const creatureName = resolveEntityDisplayName(state, victimId, sourceTemplateId);

  const baseHarvestableTags = deriveHarvestableCorpseTags(state, victimId);
  const rulesetProfiles = getActiveRuleset(state).resolveCorpseHarvestProfiles?.(state, victimId) ?? [];
  const mergedHarvestableSet = new Set<string>(baseHarvestableTags);
  const harvestYieldOverrides: Record<string, CorpseHarvestYieldOverride> = {};
  for (const profile of rulesetProfiles) {
    if (profile.yieldTag.trim().length === 0) continue;
    mergedHarvestableSet.add(profile.yieldTag);
    harvestYieldOverrides[profile.yieldTag] = profile;
  }
  const harvestableTags = Array.from(mergedHarvestableSet);
  const hasOverrides = Object.keys(harvestYieldOverrides).length > 0;
  const preserveFromDecay =
    effectiveDecayTurns >= Number.MAX_SAFE_INTEGER ||
    corpseRules?.suppressDecayTagsAny?.some((t) => semanticTags.includes(t)) === true;

  const [afterCreate, corpseId] = createEntity(state);
  let nextState = afterCreate;

  nextState = addComponent(nextState, corpseId, {
    type: ComponentType.Position,
    x,
    y,
    canShareTile: true
  });

  nextState = addComponent(nextState, corpseId, {
    type: ComponentType.Renderable,
    glyph: '%',
    fg: '#7f8c8d',
    bg: 'transparent'
  });

  const corpseComp: CorpseComponent = {
    type: ComponentType.Corpse,
    sourceEntityId: victimId,
    sourceTemplateId,
    ...(sourceRaceId !== undefined ? { sourceRaceId } : {}),
    creatureName,
    ...(creatureType !== undefined ? { creatureType } : {}),
    diedAtTurn: nextState.globalTurn,
    decayTurn: preserveFromDecay ? Number.MAX_SAFE_INTEGER : nextState.globalTurn + Math.max(1, effectiveDecayTurns),
    harvestableTags,
    harvestedTags: [],
    ...(hasOverrides ? { harvestYieldOverrides } : {})
  };
  nextState = addComponent(nextState, corpseId, corpseComp);
  const corpseEntityTags = [
    'corpse',
    ...harvestableTags.map((t) => `harvest:${t}`),
    ...(preserveFromDecay ? ['corpse:no_decay'] : [])
  ];
  nextState = addComponent(nextState, corpseId, {
    type: ComponentType.Tags,
    tags: corpseEntityTags
  });

  return { state: nextState, corpseEntityId: corpseId };
}

/**
 * Returns `true` when `corpseEntityId` is a corpse entity with at least one unharvested yield tag
 * (excluding internal necromancy `'zombie_husk'` unless it is the only remaining tag).
 */
export function canHarvestCorpseEntity(state: Readonly<GameState>, corpseEntityId: EntityId): boolean {
  const corpse = getComponent(state, corpseEntityId, ComponentType.Corpse) as CorpseComponent | undefined;
  if (!corpse) return false;
  const harvested = corpse.harvestedTags ?? [];
  return corpse.harvestableTags.some((tag) => tag !== 'zombie_husk' && !harvested.includes(tag));
}

function spawnHarvestYieldItemForActor(
  state: GameState,
  actorId: EntityId,
  corpse: CorpseComponent,
  tagToHarvest: string
): GameState {
  const matchingRule = state.campaign.rules.corpse?.harvestYieldRules?.find((r) => r.yieldTag === tagToHarvest);
  const override = corpse.harvestYieldOverrides?.[tagToHarvest];
  const spawnCount = Math.max(1, matchingRule?.count ?? 1);
  const preferredItemId = override?.itemId ?? matchingRule?.itemId;
  const matchedTemplate =
    (preferredItemId ? state.campaign.items[preferredItemId] : undefined) ??
    Object.values(state.campaign.items).find((itemDef) =>
      (itemDef.tags ?? []).includes(`harvest_yield:${tagToHarvest}`)
    );
  const itemTemplateId = preferredItemId ?? matchedTemplate?.id ?? `harvested_${tagToHarvest}`;
  const itemTags = Array.from(
    new Set<string>([
      'harvest_yield',
      tagToHarvest,
      `source:${corpse.sourceTemplateId}`,
      ...(override?.extraTags ?? [])
    ])
  );

  let nextState = state;
  for (let i = 0; i < spawnCount; i++) {
    const [afterCreate, itemId] = createEntity(nextState);
    nextState = afterCreate;

    const itemComp: ItemComponent = {
      type: ComponentType.Item,
      itemId: itemTemplateId,
      instanceId: toItemInstanceId(`${itemTemplateId}_${itemId}`),
      ...(override?.customName !== undefined ? { customName: override.customName } : {}),
      ...(override?.customDescription !== undefined ? { customDescription: override.customDescription } : {}),
      ...(override?.customBaseValue !== undefined ? { customBaseValue: override.customBaseValue } : {}),
      ...(override?.customCurrencyUnit !== undefined ? { customCurrencyUnit: override.customCurrencyUnit } : {}),
      ...(override?.harvestMetadata !== undefined ? { customMetadata: override.harvestMetadata } : {})
    };
    nextState = addComponent(nextState, itemId, itemComp);
    nextState = addComponent(nextState, itemId, {
      type: ComponentType.Renderable,
      glyph: matchedTemplate?.glyph ?? ',',
      fg: matchedTemplate?.fg ?? '#d35400',
      bg: 'transparent'
    });
    nextState = addComponent(nextState, itemId, {
      type: ComponentType.Tags,
      tags: itemTags
    });

    const inv = getComponent(nextState, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
    if (inv && inv.items.length < inv.baseCapacity) {
      nextState = addComponent(nextState, actorId, {
        ...inv,
        items: [...inv.items, itemId]
      });
    } else {
      const actorPos = getComponent(nextState, actorId, ComponentType.Position) as PositionComponent | undefined;
      if (actorPos) {
        nextState = addComponent(nextState, itemId, {
          type: ComponentType.Position,
          x: actorPos.x,
          y: actorPos.y,
          canShareTile: true
        });
      }
    }
  }
  return nextState;
}

/**
 * Harvests a specific `tagToHarvest` (`'pelt' | 'venom_gland' | 'reagent' | 'bounty_trophy' | 'zombie_husk'` or custom rule yield tag)
 * from a corpse entity (`corpseEntityId`). Consuming `'zombie_husk'` or burning the corpse destroys the husk.
 *
 * @param state Current immutable GameState.
 * @param actorId Actor harvesting or consuming the corpse.
 * @param corpseEntityId Target entity carrying `ComponentType.Corpse`.
 * @param tagToHarvest Tag to extract from `corpse.harvestableTags`.
 * @returns `{ state, success }`.
 */
export function harvestCorpseTag(
  state: GameState,
  actorId: EntityId,
  corpseEntityId: EntityId,
  tagToHarvest: string
): { readonly state: GameState; readonly success: boolean } {
  const corpse = getComponent(state, corpseEntityId, ComponentType.Corpse) as CorpseComponent | undefined;
  if (!corpse) {
    const msg = 'There is no harvestable corpse there.';
    return {
      state: isPlayerEntity(state, actorId)
        ? reportActorActionBlocked(state, actorId, {
            headText: 'No Corpse',
            logMessage: msg,
            logCategory: MessageLogCategory.System
          })
        : addMessage(state, msg, MessageLogCategory.System),
      success: false
    };
  }

  const alreadyHarvested = corpse.harvestedTags ?? [];
  if (!corpse.harvestableTags.includes(tagToHarvest) || alreadyHarvested.includes(tagToHarvest)) {
    const msg = `Nothing of type "${tagToHarvest}" remains to be harvested from the ${corpse.creatureName} corpse.`;
    return {
      state: isPlayerEntity(state, actorId)
        ? reportActorActionBlocked(state, actorId, {
            headText: 'Already Harvested',
            logMessage: msg,
            logCategory: MessageLogCategory.System
          })
        : addMessage(state, msg, MessageLogCategory.System),
      success: false
    };
  }

  const actorName = resolveEntityDisplayName(state, actorId, 'Someone');
  let nextState = state;

  if (tagToHarvest === 'zombie_husk') {
    nextState = removeEntity(nextState, corpseEntityId);
    nextState = addMessage(
      nextState,
      `${actorName} consumes the ${corpse.creatureName} corpse husk.`,
      MessageLogCategory.System
    );
    return { state: nextState, success: true };
  }

  const nextHarvested = [...alreadyHarvested, tagToHarvest];
  nextState = addComponent(nextState, corpseEntityId, {
    ...corpse,
    harvestedTags: nextHarvested
  });
  nextState = spawnHarvestYieldItemForActor(nextState, actorId, corpse, tagToHarvest);
  nextState = addMessage(
    nextState,
    `${actorName} harvests ${tagToHarvest.replace(/_/g, ' ')} from the ${corpse.creatureName} corpse.`,
    MessageLogCategory.System
  );
  return { state: nextState, success: true };
}

/**
 * Harvests the next available non-husk yield tag (`pelt`, `venom_gland`, `reagent`, `bounty_trophy`, or custom yield)
 * from `corpseEntityId` via the `'harvest'` interaction verb.
 */
export function harvestCorpseEntity(
  state: GameState,
  actorId: EntityId,
  corpseEntityId: EntityId
): { readonly state: GameState; readonly success: boolean } {
  const corpse = getComponent(state, corpseEntityId, ComponentType.Corpse) as CorpseComponent | undefined;
  if (!corpse) {
    const msg = 'There is no harvestable corpse there.';
    return {
      state: isPlayerEntity(state, actorId)
        ? reportActorActionBlocked(state, actorId, {
            headText: 'No Corpse',
            logMessage: msg,
            logCategory: MessageLogCategory.System
          })
        : addMessage(state, msg, MessageLogCategory.System),
      success: false
    };
  }
  const harvested = corpse.harvestedTags ?? [];
  const customTags = (state.campaign.rules.corpse?.harvestYieldRules ?? []).map((r) => r.yieldTag);
  const preferredOrder: ReadonlyArray<string> = [...customTags, 'pelt', 'venom_gland', 'reagent', 'bounty_trophy'];
  const nextTag =
    preferredOrder.find((tag) => corpse.harvestableTags.includes(tag) && !harvested.includes(tag)) ??
    corpse.harvestableTags.find((tag) => tag !== 'zombie_husk' && !harvested.includes(tag));
  if (!nextTag) {
    const msg = `Nothing usable remains on the ${corpse.creatureName} corpse.`;
    return {
      state: isPlayerEntity(state, actorId)
        ? reportActorActionBlocked(state, actorId, {
            headText: 'Depleted',
            logMessage: msg,
            logCategory: MessageLogCategory.System
          })
        : addMessage(state, msg, MessageLogCategory.System),
      success: false
    };
  }
  return harvestCorpseTag(state, actorId, corpseEntityId, nextTag);
}

/**
 * Ticks corpse decay across the active map and removes any corpses whose `decayTurn <= state.globalTurn`
 * or that occupy an active `'fire'` hazard field (fire denial preventing necromancy/revival).
 *
 * @param state Current immutable GameState.
 * @returns Updated GameState.
 */
export function tickCorpseDecay(state: GameState): GameState {
  let nextState = state;
  const entitiesSnapshot = [...nextState.entities];
  const suppressDecayTags = state.campaign.rules.corpse?.suppressDecayTagsAny ?? [];

  for (const entityId of entitiesSnapshot) {
    const corpse = getComponent(nextState, entityId, ComponentType.Corpse) as CorpseComponent | undefined;
    if (!corpse) continue;

    const tags = (getComponent(nextState, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
    const decaySuppressed = tags.includes('corpse:no_decay') || suppressDecayTags.some((t) => tags.includes(t));

    if (!decaySuppressed && nextState.globalTurn >= corpse.decayTurn) {
      nextState = removeEntity(nextState, entityId);
      continue;
    }

    const pos = getComponent(nextState, entityId, ComponentType.Position) as PositionComponent | undefined;
    if (pos) {
      const tileEntities = getEntitiesAtPosition(nextState, pos.x, pos.y, pos.z ?? 0);
      const hasFireOnTile = tileEntities.some((eid) => {
        const field = getComponent(nextState, eid, ComponentType.Field);
        if (!field || !('fieldType' in field)) return false;
        return resolveFieldBehaviorProfile(nextState.campaign.fields[field.fieldType]).incineratesCorpse;
      });
      if (hasFireOnTile) {
        nextState = removeEntity(nextState, entityId);
      }
    }
  }

  return nextState;
}
