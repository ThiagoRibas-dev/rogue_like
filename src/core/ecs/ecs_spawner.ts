import {
  ComponentType,
  type PositionComponent,
  type RenderableComponent,
  type ActorComponent,
  type FighterComponent,
  type AIComponent,
  type PlayerComponent,
  type InventoryComponent,
  type QuestLogComponent,
  type LockComponent,
  type InteractableComponent,
  type ResourcePoolComponent,
  type ResourcePoolEntry,
  type RulesetDataComponent,
  type TagsComponent,
  type ScheduleComponent
} from '../../types/components.types.ts';
import { formatActorResourcePoolKey } from '../../constants/protocol_keys.constants.ts';
import { type EntityId, type GameState, toEntityId } from '../../types/game-state.types.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import { IntentType } from '../../types/intents/intent.enum.ts';
import type { StartDialogueIntent } from '../../types/intents/ui.intents.ts';
import type { Intent } from '../../types/intents/intent.union.ts';
import { rollFacetValue, rollPersonalityValue } from '../rng.ts';
import { createNeedsComponentForActor } from '../../systems/psychology/needs.system.ts';
import { generateActorPreferences } from '../../systems/psychology/preferences.system.ts';
import { buildInitialLaborProfile } from '../../systems/labor/job_registry.ts';
import { registerWorkshop } from '../../systems/labor/workshop.system.ts';
import { createLifeCycleComponentForActor } from '../../systems/lifecycle/age_stage.system.ts';
import { seedShopReadyCashFields } from '../../systems/macro/settlement_registry.ts';
import { bindActorSchedulePlaces } from '../../systems/schedule.system.ts';
import { TAG_PREFIX_SPECIES } from '../../constants/lifecycle.constants.ts';
import {
  DEFAULT_MAX_SATIATION,
  FacetBindingKey,
  PATIENCE_FACET_DIVISOR,
  PATIENCE_THRESHOLD_BASE,
  PLAYER_TEMPLATE_ID,
  TAG_PREFIX_CREATURE_TYPE,
  TAG_PREFIX_WORKSHOP
} from '../../constants/personality.constants.ts';
import { resolveBoundFacetValue } from '../../utils/psychology_facets.ts';
import { withEcsBatch } from './ecs_batch.ts';
import { addComponent, getComponent, removeComponent } from './ecs_core.ts';
import { createDefaultMemoryComponent } from './ecs_display.ts';
import { spawnItem } from './ecs_item_promoter.ts';
import { equipActorDefaultArmaments, initializeActorEquipmentAndInventory } from './ecs_spawner_equipment.ts';

/**
 * Spawns an entity from a template at the given coordinates.
 * @param state The current game state.
 * @param templateId The ID of the template from ENTITY_TEMPLATES.
 * @param x The map X coordinate.
 * @param y The map Y coordinate.
 * @param dynamicTraits Optional additional traits to apply to the entity at spawn.
 * @param staticInventory Optional array of item IDs to place into the entity's inventory.
 * @returns A tuple of the updated state and the new EntityId.
 */
export function spawnEntity(
  state: GameState,
  templateId: string,
  x: number,
  y: number,
  dynamicTraits?: ReadonlyArray<string>,
  staticInventory?: ReadonlyArray<string>,
  z = 0
): [GameState, EntityId] {
  const template = state.campaign.entities[templateId];
  if (!template) throw new Error(`Unknown entity template: ${templateId}`);

  const batched = withEcsBatch(state, (batch) => {
    const entityId = batch.createEntity();
    const pos: PositionComponent = { type: ComponentType.Position, x, y, ...(z !== 0 ? { z } : {}) };
    const render: RenderableComponent = {
      type: ComponentType.Renderable,
      glyph: template.glyph,
      fg: template.fg,
      bg: template.bg,
      ...(template.spriteId !== undefined ? { spriteId: template.spriteId } : {})
    };

    batch.addComponent(entityId, pos);
    batch.addComponent(entityId, { type: ComponentType.Template, templateId });

    if (template.renderable !== false) {
      batch.addComponent(entityId, render);
    }

    if (template.trap) {
      batch.addComponent(entityId, {
        type: ComponentType.Trap,
        triggerId: template.trap.triggerId,
        triggered: false,
        canReset: template.trap.canReset ?? true,
        ...(template.trap.captureProfile !== undefined ? { captureProfile: template.trap.captureProfile } : {})
      });
    }

    if (template.isActor) {
      const actor: ActorComponent = {
        type: ComponentType.Actor,
        speed: template.speed ?? 100,
        ...(template.languages !== undefined ? { languages: template.languages } : {}),
        ...(template.primaryLanguage !== undefined ? { primaryLanguage: template.primaryLanguage } : {}),
        ...(template.illiterate !== undefined ? { illiterate: template.illiterate } : {})
      };
      batch.addComponent(entityId, actor);
    }

    if (template.resourcePools && Object.keys(template.resourcePools).length > 0) {
      const pools: Record<string, ResourcePoolEntry> = {};
      for (const [key, spec] of Object.entries(template.resourcePools)) {
        const poolKey = formatActorResourcePoolKey(spec.id || key);
        pools[poolKey] = {
          current: spec.current ?? spec.max,
          max: spec.max,
          refreshCycle: spec.refreshCycle,
          resetOnRest: spec.resetOnRest
        };
      }
      const poolComp: ResourcePoolComponent = {
        type: ComponentType.ResourcePool,
        pools
      };
      batch.addComponent(entityId, poolComp);
    }

    if (template.fighter) {
      const fighter: FighterComponent = {
        type: ComponentType.Fighter,
        maxHp: template.fighter.maxHp,
        hp: template.fighter.maxHp,
        attack: template.fighter.attack,
        defense: template.fighter.defense,
        xp: 0,
        level: 1,
        xpGiven: template.fighter.xpGiven ?? 0
      };
      batch.addComponent(entityId, fighter);
    }

    if (template.ai) {
      const ai: AIComponent = {
        type: ComponentType.AI,
        profileId: template.ai.profileId,
        ...(template.ai.aggroRadius !== undefined ? { aggroRadius: template.ai.aggroRadius } : {}),
        ...(template.ai.wanders !== undefined ? { wanders: template.ai.wanders } : {}),
        ...(template.ai.friendlyFireDisposition !== undefined
          ? { friendlyFireDisposition: template.ai.friendlyFireDisposition }
          : {})
      };
      batch.addComponent(entityId, ai);
    }

    if (template.faction) {
      batch.addComponent(entityId, {
        type: ComponentType.Faction,
        factionId: template.faction
      });
    }

    if (template.tags && template.tags.length > 0) {
      batch.addComponent(entityId, {
        type: ComponentType.Tags,
        tags: template.tags
      });
    }

    const combinedTraits = [...(template.traits ?? []), ...(dynamicTraits ?? [])];
    if (combinedTraits.length > 0) {
      batch.addComponent(entityId, {
        type: ComponentType.Traits,
        traits: combinedTraits
      });
    }

    if (template.persistent) {
      batch.addComponent(entityId, {
        type: ComponentType.Persistent
      });
    }

    if (template.memory) {
      let facets = template.memory.facets ? { ...template.memory.facets } : undefined;
      let values = template.memory.values ? { ...template.memory.values } : undefined;

      if (!facets || !values) {
        const firstKey = Object.keys(state.campaign.personalityGeneration)[0];
        const table = firstKey ? state.campaign.personalityGeneration[firstKey] : undefined;
        if (!facets && table && table.facets.length > 0) {
          facets = {};
          for (const f of table.facets) facets[f] = rollFacetValue();
        }
        if (!values && table && table.values.length > 0) {
          values = {};
          for (const v of table.values) values[v] = rollPersonalityValue();
        }
      }

      const patienceFacet = resolveBoundFacetValue(
        facets,
        state.campaign.rules.psychology,
        FacetBindingKey.TalkPatience
      );
      const derivedThreshold = Math.floor(patienceFacet / PATIENCE_FACET_DIVISOR) + PATIENCE_THRESHOLD_BASE;

      batch.addComponent(entityId, {
        type: ComponentType.Memory,
        factionStandings: template.memory.factionStandings ?? {},
        grudges: template.memory.grudges ?? [],
        facts: template.memory.facts ?? [],
        facets,
        values,
        stress: template.memory.stress ?? 0,
        thoughts: template.memory.thoughts
          ? template.memory.thoughts.map((t) => ({
              ...t,
              relatedEntityId: t.relatedEntityId !== undefined ? toEntityId(t.relatedEntityId) : undefined
            }))
          : [],
        knowledge: template.memory.knowledge ?? {},
        timesTalked: template.memory.timesTalked ?? 0,
        timesTraded: template.memory.timesTraded ?? 0,
        timesIntimidated: template.memory.timesIntimidated ?? 0,
        timesHelped: template.memory.timesHelped ?? 0,
        timesBetrayed: template.memory.timesBetrayed ?? 0,
        patienceThreshold: template.memory.patienceThreshold ?? derivedThreshold,
        annoyedDuration: template.memory.annoyedDuration ?? 0,
        gratefulDuration: template.memory.gratefulDuration ?? 0,
        deflectionLines: template.memory.deflectionLines,
        ...(template.deedReactionRules ? { deedReactionRules: template.deedReactionRules } : {})
      });
    } else if (template.deedReactionRules && template.deedReactionRules.length > 0) {
      batch.addComponent(entityId, {
        ...createDefaultMemoryComponent(),
        deedReactionRules: template.deedReactionRules
      });
    }

    if (template.dialogueId) {
      batch.addComponent(entityId, {
        type: ComponentType.Dialogue,
        dialogueId: template.dialogueId
      });
    }

    if (template.attitude) {
      batch.addComponent(entityId, {
        type: ComponentType.Attitude,
        attitude: template.attitude
      });
    }

    if (template.lock) {
      batch.addComponent(entityId, {
        type: ComponentType.Lock,
        difficulty: template.lock.difficulty,
        keyTag: template.lock.keyTag,
        locked: template.lock.locked,
        jammed: template.lock.jammed,
        breakable: template.lock.breakable
      } as LockComponent);

      const interactable = batch.getComponent(entityId, ComponentType.Interactable) as
        InteractableComponent | undefined;
      const intents = interactable ? [...interactable.intents] : [];

      intents.push({
        type: IntentType.Apply,
        entityId: -1 as unknown as EntityId,
        verb: template.lock.locked ? 'unlock' : 'open',
        target: { type: 'self' } as const
      } as Intent);

      if (template.lock.breakable) {
        intents.push({
          type: IntentType.Apply,
          entityId: -1 as unknown as EntityId,
          verb: 'kick',
          target: { type: 'self' } as const
        } as Intent);
      }

      if (interactable) {
        batch.addComponent(entityId, { ...interactable, intents });
      } else {
        batch.addComponent(entityId, {
          type: ComponentType.Interactable,
          intents
        });
      }
    }

    if (template.structural) {
      const s = template.structural;
      const defaultHardnessByMaterial: Readonly<Record<string, number>> = {
        paper: 0,
        cloth: 0,
        rope: 0,
        glass: 1,
        ice: 0,
        leather: 2,
        hide: 2,
        wood: 5,
        darkwood: 5,
        stone: 8,
        iron: 10,
        steel: 10,
        cold_iron: 10,
        alchemical_silver: 8,
        silver: 8,
        mithral: 15,
        adamantine: 20
      };
      const defaultHpPerInchByMaterial: Readonly<Record<string, number>> = {
        paper: 2,
        cloth: 2,
        rope: 2,
        glass: 1,
        ice: 3,
        leather: 5,
        hide: 5,
        wood: 10,
        darkwood: 10,
        stone: 15,
        iron: 30,
        steel: 30,
        cold_iron: 30,
        alchemical_silver: 10,
        silver: 10,
        mithral: 30,
        adamantine: 40
      };
      const computedMaxHp =
        s.maxHp ?? Math.max(1, Math.round(s.thicknessInches * (defaultHpPerInchByMaterial[s.materialId] ?? 10)));
      const computedHp = s.isRuined === true ? 0 : (s.hp ?? computedMaxHp);
      const computedHardness = s.hardnessOverride ?? defaultHardnessByMaterial[s.materialId] ?? 5;
      batch.addComponent(entityId, {
        type: ComponentType.Structural,
        materialTag: s.materialId,
        hardness: computedHardness,
        hp: computedHp,
        maxHp: computedMaxHp,
        breakDc: s.breakDc ?? 15,
        objectSize: 'medium',
        ...(s.isDoor !== undefined ? { isDoor: s.isDoor } : {}),
        ...(s.isOpen !== undefined ? { isOpen: s.isOpen } : {}),
        ...(s.isStuck !== undefined ? { jammed: s.isStuck } : {}),
        ...(s.isSpiked === true ? { jammed: true, spikedByEntityId: entityId } : {}),
        ...(s.isRuined === true || computedHp === 0 ? { ruined: true } : {})
      });
      if (s.isLocked !== undefined && !batch.getComponent(entityId, ComponentType.Lock)) {
        batch.addComponent(entityId, {
          type: ComponentType.Lock,
          difficulty: s.openLockDc ?? 20,
          locked: s.isLocked,
          breakable: true
        });
      }
    }

    if (template.dialogueId) {
      batch.addComponent(entityId, {
        type: ComponentType.Interactable,
        intents: [
          {
            type: IntentType.StartDialogue,
            entityId: -1 as unknown as EntityId,
            targetId: entityId,
            dialogueId: template.dialogueId
          } as StartDialogueIntent
        ]
      });
    }

    if (templateId === PLAYER_TEMPLATE_ID) {
      const player: PlayerComponent = { type: ComponentType.Player };
      batch.addComponent(entityId, player);
      batch.addComponent(entityId, {
        type: ComponentType.Hunger,
        satiation: state.campaign.rules.hunger.maxSatiation || DEFAULT_MAX_SATIATION
      });

      const questLog: QuestLogComponent = {
        type: ComponentType.QuestLog,
        quests: {}
      };
      batch.addComponent(entityId, questLog);
    }

    if (
      !batch.getComponent(entityId, ComponentType.Memory) &&
      (templateId === PLAYER_TEMPLATE_ID ||
        template.shop !== undefined ||
        template.dialogueId !== undefined ||
        template.enablePsychology === true)
    ) {
      batch.addComponent(entityId, createDefaultMemoryComponent());
    }

    const initialLaborProfile = buildInitialLaborProfile(state.campaign, template);
    if (initialLaborProfile !== undefined) {
      batch.addComponent(entityId, initialLaborProfile);
    }

    return entityId;
  });

  const entityId = batched.result;
  let nextState = initializeActorEquipmentAndInventory(batched.state, entityId, templateId, template);

  if (template.shop) {
    const shopInventoryIds: EntityId[] = [];
    if (template.shop.inventory) {
      for (const itemId of template.shop.inventory) {
        if (state.campaign.items[itemId]) {
          let itemEntityId: EntityId;
          [nextState, itemEntityId] = spawnItem(nextState, itemId, x, y, z);
          nextState = removeComponent(nextState, itemEntityId, ComponentType.Position);
          shopInventoryIds.push(itemEntityId);
        }
      }
    }
    const shopCmp = seedShopReadyCashFields(nextState, {
      type: ComponentType.Shop,
      inventory: shopInventoryIds,
      markupMultiplier: template.shop.markupMultiplier,
      buyTags: template.shop.buyTags,
      sellTags: template.shop.sellTags,
      supplierHierarchyId: template.shop.supplierHierarchyId
    });
    nextState = addComponent(nextState, entityId, shopCmp);
  }

  if (staticInventory && staticInventory.length > 0) {
    const inventory = getComponent(nextState, entityId, ComponentType.Inventory) as InventoryComponent | undefined;
    if (!inventory) {
      console.warn(`Entity template ${templateId} does not have an InventoryComponent, ignoring static inventory.`);
    } else {
      const itemEntityIds: EntityId[] = [];
      for (const itemId of staticInventory) {
        if (state.campaign.items[itemId]) {
          let itemEntityId: EntityId;
          [nextState, itemEntityId] = spawnItem(nextState, itemId, x, y, z);
          nextState = removeComponent(nextState, itemEntityId, ComponentType.Position);
          itemEntityIds.push(itemEntityId);
        } else {
          console.warn(`Static inventory item ${itemId} not found in items registry.`);
        }
      }
      if (itemEntityIds.length > 0) {
        nextState = addComponent(nextState, entityId, {
          ...inventory,
          items: [...inventory.items, ...itemEntityIds]
        });
      }
    }
  }

  nextState = equipActorDefaultArmaments(nextState, entityId, templateId, x, y);
  nextState = getActiveRuleset(nextState).onEntitySpawned?.(nextState, entityId) ?? nextState;
  nextState = getActiveRuleset(nextState).syncActorSpatialFootprint?.(nextState, entityId) ?? nextState;

  const actorTagSet = new Set<string>(template.tags ?? []);
  const liveTags = (getComponent(nextState, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags;
  if (liveTags) {
    for (const tag of liveTags) actorTagSet.add(tag);
  }
  const rulesetComp = getComponent(nextState, entityId, ComponentType.RulesetData) as RulesetDataComponent | undefined;
  const rulesetCreatureType = rulesetComp?.payload['creatureType'] ?? template.rulesetData?.['creatureType'];
  if (typeof rulesetCreatureType === 'string' && rulesetCreatureType.length > 0) {
    actorTagSet.add(`${TAG_PREFIX_CREATURE_TYPE}${rulesetCreatureType.toLowerCase()}`);
  }
  const actorTags = Array.from(actorTagSet);

  if (template.needs !== undefined || template.enablePsychology === true || templateId === PLAYER_TEMPLATE_ID) {
    nextState = addComponent(
      nextState,
      entityId,
      createNeedsComponentForActor(nextState.campaign, actorTags, template.needs, nextState.globalTurn ?? 0)
    );
  }

  const occupationDef =
    template.occupationId !== undefined ? nextState.campaign.occupations[template.occupationId] : undefined;
  const resolvedScheduleId = template.scheduleId ?? occupationDef?.defaultScheduleTemplateId;
  const hasScheduleOverrides = template.scheduleOverrides !== undefined && template.scheduleOverrides.length > 0;
  if (templateId !== PLAYER_TEMPLATE_ID && (resolvedScheduleId !== undefined || hasScheduleOverrides)) {
    const scheduleComp: ScheduleComponent = {
      type: ComponentType.Schedule,
      ...(resolvedScheduleId !== undefined ? { templateId: resolvedScheduleId } : {}),
      ...(hasScheduleOverrides ? { customBlocks: template.scheduleOverrides } : {}),
      boundPlaces: {}
    };
    nextState = addComponent(nextState, entityId, scheduleComp);
    nextState = bindActorSchedulePlaces(nextState, entityId, { x, y, z });
  }

  if (
    template.preferences !== undefined ||
    template.preferencePoolId !== undefined ||
    template.enablePsychology === true ||
    template.occupationId !== undefined ||
    templateId === PLAYER_TEMPLATE_ID
  ) {
    const prefs = generateActorPreferences(nextState.campaign, {
      templateId,
      tags: actorTags,
      ...(template.faction !== undefined ? { factionId: template.faction } : {}),
      ...(template.occupationId !== undefined ? { occupationId: template.occupationId } : {}),
      ...(template.preferencePoolId !== undefined ? { preferencePoolId: template.preferencePoolId } : {}),
      seed: `${templateId}:${entityId}:${x}:${y}:${nextState.globalTurn ?? 0}`,
      ...(template.preferences !== undefined ? { explicitPreferences: template.preferences } : {})
    });
    nextState = addComponent(nextState, entityId, prefs);
  }

  const workshopTag = template.tags?.find((t) => t.startsWith(TAG_PREFIX_WORKSHOP));
  if (workshopTag) {
    nextState = registerWorkshop(nextState, entityId, workshopTag);
  }

  if (template.husbandryProfile) {
    const spawnTurn = nextState.globalTurn ?? 0;
    const lastYieldTurnByVerb: Record<string, number> = {};
    const readyYieldByVerb: Record<string, boolean> = {};
    for (const y of template.husbandryProfile.yields) {
      lastYieldTurnByVerb[y.verb] = spawnTurn;
      readyYieldByVerb[y.verb] = false;
    }
    nextState = addComponent(nextState, entityId, {
      type: ComponentType.Husbandry,
      speciesTag: template.husbandryProfile.speciesTag,
      lastFedTurn: spawnTurn,
      isFed: true,
      quality: 1.0,
      lastYieldTurnByVerb,
      readyYieldByVerb,
      lastUpdatedTurn: spawnTurn
    });
  }

  if (template.lifeCycle !== undefined && getComponent(nextState, entityId, ComponentType.LifeCycle) === undefined) {
    const lcSpec = template.lifeCycle;
    const lifeCycleComp = createLifeCycleComponentForActor(nextState, lcSpec.stageTableId, {
      ...(lcSpec.initialStageId !== undefined ? { initialStageId: lcSpec.initialStageId } : {}),
      ...(lcSpec.initialAgeDays !== undefined ? { initialAgeDays: lcSpec.initialAgeDays } : {}),
      ...(lcSpec.initialAgeYears !== undefined ? { initialAgeYears: lcSpec.initialAgeYears } : {}),
      ...(lcSpec.lifespanDaysOverride !== undefined ? { lifespanDaysOverride: lcSpec.lifespanDaysOverride } : {}),
      ...(lcSpec.genderId !== undefined ? { genderId: lcSpec.genderId } : {})
    });
    nextState = addComponent(nextState, entityId, lifeCycleComp);

    if (lcSpec.speciesTag !== undefined) {
      const spTag = lcSpec.speciesTag.startsWith(TAG_PREFIX_SPECIES)
        ? lcSpec.speciesTag
        : `${TAG_PREFIX_SPECIES}${lcSpec.speciesTag}`;
      const existingTags =
        (getComponent(nextState, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
      if (!existingTags.includes(spTag)) {
        nextState = addComponent(nextState, entityId, {
          type: ComponentType.Tags,
          tags: [...existingTags, spTag]
        });
      }
    }
  }

  if (
    template.ambitionIds !== undefined &&
    template.ambitionIds.length > 0 &&
    getComponent(nextState, entityId, ComponentType.Ambition) === undefined
  ) {
    const validIds = template.ambitionIds.filter((id) => nextState.campaign.ambitions?.[id] !== undefined);
    const seedIds = validIds.length > 0 ? validIds : template.ambitionIds;
    nextState = addComponent(nextState, entityId, {
      type: ComponentType.Ambition,
      ...(seedIds[0] !== undefined ? { primaryAmbitionId: seedIds[0] } : {}),
      discoveredAmbitionIds: [...seedIds],
      activeAmbitionIds: [...seedIds],
      completedAmbitionIds: [],
      failedAmbitionIds: []
    });
  }

  return [nextState, entityId];
}
