import { describe, expect, test } from 'bun:test';
import { addComponent, getComponent, getPlayerEntityId } from '../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../src/core/ecs/ecs_item_promoter.ts';
import {
  consumeResourcePool,
  refreshActorAndEquipmentResourcePools,
  resolveResourcePoolEntry
} from '../../src/core/ecs/ecs_lifecycle.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { createBlankSlateCampaign } from '../../src/editor/blank_slate_campaign.ts';
import { DEFAULT_DUNGEON_GENERATION_STAGES, runDungeonGenerationPipeline } from '../../src/map/generator_stages.ts';
import {
  convertLegacyPriorityBehaviorToUtilityScore,
  processAITurn,
  registerUtilityConsiderationEvaluator
} from '../../src/systems/ai.system.ts';
import {
  deriveHarvestableCorpseTags,
  harvestCorpseTag,
  spawnCorpseForSlainEntity,
  tickCorpseDecay
} from '../../src/systems/corpse.system.ts';
import { resolveDurabilityConfig, resolveDurabilityToolTags } from '../../src/systems/durability.system.ts';
import {
  feedActorFromItem,
  processHungerTick,
  resolveActorMetabolismMultiplier
} from '../../src/systems/hunger.system.ts';
import {
  buildAnatomyEquipmentSlots,
  resolveConsoleItemHandRequirement
} from '../../src/systems/inventory/equipment_slots.ts';
import { grantAndEquipItemToActor } from '../../src/systems/inventory.system.ts';
import {
  evaluateActorDialogueComprehension,
  evaluateActorLiteracy,
  getLanguageDisplayName,
  resolveLanguageRegistry
} from '../../src/systems/language.system.ts';
import { syncActorNeedsToTurn } from '../../src/systems/psychology/needs.system.ts';
import {
  evaluateActorRestSafety,
  evaluateHighestPartyWatchAwareness,
  resolveCampWatchSchedule
} from '../../src/systems/rest.system.ts';
import {
  defaultPlaceTagForActivity,
  resolveActiveScheduleBlock
} from '../../src/systems/schedule.system.ts';
import { advanceWorldTimeBulk } from '../../src/systems/world_time_skip.ts';
import type { CampaignData } from '../../src/types/campaign.types.ts';
import {
  ComponentType,
  type ActorComponent,
  type CorpseComponent,
  type HungerComponent,
  type InventoryComponent,
  type NeedsComponent,
  type ResourcePoolComponent,
  type ScheduleComponent,
  type StatusEffectsComponent
} from '../../src/types/components.types.ts';
import { isMaterialMetallic, resolveMaterialDefinition } from '../../src/utils/material_registry.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

describe('M219B Track A — Declarative Schemas & Data-Driven Registries (14 Gaps)', () => {
  test('1-2. Custom anatomyBodyPlans, slotAliases, and Console resolveItemHandRequirement', () => {
    const base = createBlankSlateCampaign('classic');
    const campaign: CampaignData = {
      ...base,
      anatomyBodyPlans: {
        insectoid_hexapod: {
          id: 'insectoid_hexapod',
          label: 'Hexapod Insectoid',
          slots: [
            { slotId: 'head_0', slotType: 'head' },
            { slotId: 'body_0', slotType: 'body' },
            { slotId: 'main_hand_0', slotType: 'main_hand' },
            { slotId: 'off_hand_0', slotType: 'off_hand' },
            { slotId: 'mid_hand_0', slotType: 'mid_hand' },
            { slotId: 'mid_hand_1', slotType: 'mid_hand' }
          ]
        }
      },
      slotAliases: {
        claw_pair: {
          id: 'claw_pair',
          requestedType: 'claw_pair',
          matchingSlotTypes: ['main_hand', 'off_hand', 'mid_hand'],
          exactMatchFirst: true
        }
      },
      items: {
        ...base.items,
        heavy_halberd: {
          id: 'heavy_halberd',
          name: 'Heavy Halberd',
          description: 'Two-handed polearm',
          glyph: '/',
          fg: '#ccc',
          bg: '#000',
          slot: 'two_handed',
          handsRequired: 2,
          tags: ['two_handed']
        },
        light_dagger: {
          id: 'light_dagger',
          name: 'Light Dagger',
          description: 'Light blade',
          glyph: ')',
          fg: '#ccc',
          bg: '#000',
          slot: 'main_hand',
          handsRequired: 1,
          tags: ['light_weapon']
        }
      }
    };

    const slots = buildAnatomyEquipmentSlots('insectoid_hexapod', campaign);
    expect(slots.length).toBe(6);
    expect(slots.filter((s) => s.slotType === 'mid_hand').length).toBe(2);

    let state = buildGameState(campaign);
    const playerId = getPlayerEntityId(state)!;
    const [s1, halberdId] = spawnItem(state, 'heavy_halberd', 0, 0);
    const [s2, daggerId] = spawnItem(s1, 'light_dagger', 0, 0);
    state = s2;
    expect(resolveConsoleItemHandRequirement(state, playerId, halberdId).requiredHands).toBe(2);
    expect(resolveConsoleItemHandRequirement(state, playerId, daggerId).requiredHands).toBe(1);
  });

  test('3. Hunger metabolism multipliers, starvation damage interval, and food spoilage tracking', () => {
    const base = createBlankSlateCampaign('classic');
    const campaign: CampaignData = {
      ...base,
      rules: {
        ...base.rules,
        hunger: {
          ...base.rules.hunger,
          satiationLossPerStandardTurn: 10,
          starvingDamage: 3,
          starvingDamageIntervalTurns: 2,
          sizeMetabolismMultipliers: { large: 2.0 },
          enableSpoilage: true,
          spoiledSatiationMultiplier: 0.25
        }
      },
      items: {
        ...base.items,
        stale_ration: {
          id: 'stale_ration',
          name: 'Stale Ration',
          description: 'Old meat',
          glyph: '%',
          fg: '#963',
          bg: '#000',
          satiationRestore: 200,
          spoilage: { turnsUntilSpoiled: 5 }
        }
      }
    };

    let state = buildGameState(campaign);
    const playerId = getPlayerEntityId(state)!;
    state = addComponent(state, playerId, {
      type: ComponentType.Tags,
      tags: ['size:large']
    });
    expect(resolveActorMetabolismMultiplier(state, playerId)).toBe(2.0);

    // Put actor into starvation and verify interval gating
    const hpBefore = getComponent(state, playerId, ComponentType.Fighter)!.hp;
    state = addComponent(state, playerId, { type: ComponentType.Hunger, satiation: 0 });
    state = { ...state, globalTurn: 10 };
    state = processHungerTick(state, playerId, 100);
    const hpAfter = getComponent(state, playerId, ComponentType.Fighter)!.hp;
    expect(hpAfter).toBe(hpBefore - 3);

    // Immediately next turn (interval=2) should NOT apply another starvation hit
    const afterFirstHunger = getComponent(state, playerId, ComponentType.Hunger) as HungerComponent;
    expect(afterFirstHunger.lastStarvationDamageTurn).toBe(10);
    state = { ...state, globalTurn: 11 };
    state = processHungerTick(state, playerId, 100);
    expect(getComponent(state, playerId, ComponentType.Fighter)!.hp).toBe(hpAfter);

    // Feed spoiled item and verify spoilage penalty + lastConsumedContribution tracking
    const [sWithItem, itemId] = spawnItem(state, 'stale_ration', 0, 0);
    state = addComponent(sWithItem, itemId, {
      type: ComponentType.Tags,
      tags: ['spoiled']
    });
    const fedRes = feedActorFromItem(state, playerId, itemId, 200);
    expect(fedRes.isSpoiled).toBe(true);
    expect(fedRes.netSatiationGain).toBe(50);
    const fedHunger = getComponent(fedRes.state, playerId, ComponentType.Hunger) as HungerComponent;
    expect(fedHunger.lastConsumedContribution).toBe(50);
    expect(fedHunger.spoiledStacks).toBe(1);
  });

  test('4. Custom needRecoveryDrivers & save-rollback watermark rewind', () => {
    const base = createBlankSlateCampaign('classic');
    const campaign: CampaignData = {
      ...base,
      needDefinitions: {
        ...base.needDefinitions,
        rest: {
          id: 'rest',
          label: 'Rest',
          defaultMax: 100,
          defaultCurrent: 50,
          decayPerInterval: 2,
          enabledByDefault: true,
          exemptTagsAny: [],
          optInTagsAny: [],
          thoughtTriggers: [],
          recoveryDriver: 'meditate_focus'
        }
      },
      needRecoveryDrivers: {
        meditate_focus: {
          id: 'meditate_focus',
          label: 'Meditate Focus',
          mode: 'tag_proximity',
          radius: 3,
          requiredTagsAny: ['shrine_focus'],
          recoveryRate: 8
        }
      },
      entities: {
        ...base.entities,
        meditation_shrine: {
          id: 'meditation_shrine',
          name: 'Shrine',
          glyph: '_',
          fg: '#0ff',
          bg: '#000',
          isActor: false,
          tags: ['shrine_focus']
        }
      }
    };

    let state = buildGameState(campaign);
    const playerId = getPlayerEntityId(state)!;
    const pPos = getComponent(state, playerId, ComponentType.Position)!;
    const [sShrine] = spawnEntity(state, 'meditation_shrine', pPos.x + 1, pPos.y);
    state = addComponent(sShrine, playerId, {
      type: ComponentType.Needs,
      needs: { rest: { current: 50, max: 100, decayPerInterval: 2 } },
      lastSyncTurn: 100
    } as NeedsComponent);

    // Rollback watermark test: targetTurn (20) < lastSyncTurn (100) must clamp watermark safely
    state = syncActorNeedsToTurn(state, playerId, 20);
    const rewound = getComponent(state, playerId, ComponentType.Needs) as NeedsComponent;
    expect(rewound.lastSyncTurn).toBe(20);

    // Advance 20 turns next to shrine -> custom driver recovers rest
    state = syncActorNeedsToTurn(state, playerId, 40);
    const recovered = getComponent(state, playerId, ComponentType.Needs) as NeedsComponent;
    expect((recovered.needs.rest?.current ?? 0) > 50).toBe(true);
  });

  test('5-6. Declarative rules.rest blocking tags, cover awareness bonuses, and CampWatchRoster rotation', () => {
    const base = createBlankSlateCampaign('classic');
    const campaign: CampaignData = {
      ...base,
      rules: {
        ...base.rules,
        rest: {
          blockOnPerTurnStatus: true,
          blockOnStarving: true,
          blockOnVisibleHostiles: true,
          blockingStatusTagsAny: ['cursed_nightmare'],
          blockingActorTagsAny: [],
          blockingTileTagsAny: ['swamp_bog'],
          coverAwarenessBonuses: { high_cover: 4 },
          proneAwarenessPenalty: -3
        },
        campWatch: {
          sleepingAwarenessPenalty: -10,
          defaultAmbushSpotDc: 15,
          shiftDurationHours: 2,
          defaultWatchShifts: 4,
          watcherPerceptionSkillId: 'spot'
        }
      },
      status: {
        ...base.status,
        nightmare_hex: {
          id: 'nightmare_hex',
          name: 'Nightmare Hex',
          description: 'Prevents sleep',
          color: '#a0f',
          detrimental: true,
          tags: ['cursed_nightmare']
        }
      }
    };

    let state = buildGameState(campaign);
    const playerId = getPlayerEntityId(state)!;
    state = addComponent(state, playerId, {
      type: ComponentType.StatusEffects,
      activeEffects: [{ effectId: 'nightmare_hex', duration: 5 }]
    } as StatusEffectsComponent);

    const safety = evaluateActorRestSafety(state, playerId);
    expect(safety.safe).toBe(false);

    // Clear nightmare and evaluate watch roster rotation
    state = addComponent(state, playerId, { type: ComponentType.StatusEffects, activeEffects: [] });
    const roster = resolveCampWatchSchedule(state, playerId, 8);
    expect(roster.shifts.length).toBe(4);
    expect(roster.shifts[0]?.watcherId).toBe(playerId);

    const awareness = evaluateHighestPartyWatchAwareness(state, playerId);
    expect(typeof awareness.bestModifier).toBe('number');
  });

  test('7. Custom rules.corpse decay, suppression tags, and custom harvest yield table', () => {
    const base = createBlankSlateCampaign('classic');
    const campaign: CampaignData = {
      ...base,
      items: {
        ...base.items,
        chitin_plate_scrap: {
          id: 'chitin_plate_scrap',
          name: 'Chitin Plate Scrap',
          description: 'Harvested carapace',
          glyph: ',',
          fg: '#7a5',
          bg: '#000'
        }
      },
      entities: {
        ...base.entities,
        beetle: {
          id: 'beetle',
          name: 'Giant Beetle',
          glyph: 'b',
          fg: '#7a5',
          bg: '#000',
          isActor: true,
          fighter: { maxHp: 10, attack: 3, defense: 2, xpGiven: 20 },
          speed: 100,
          faction: 'monsters',
          tags: ['insectoid_carapace']
        },
        wisp: {
          id: 'wisp',
          name: 'Ether Wisp',
          glyph: 'w',
          fg: '#9ff',
          bg: '#000',
          isActor: true,
          fighter: { maxHp: 10, attack: 3, defense: 2, xpGiven: 20 },
          speed: 100,
          faction: 'monsters',
          tags: ['no_corpse_custom']
        }
      },
      rules: {
        ...base.rules,
        corpse: {
          defaultDecayTurns: 12,
          suppressCorpseTagsAny: ['no_corpse_custom'],
          harvestYieldRules: [
            {
              id: 'beetle_chitin',
              matchTagsAny: ['insectoid_carapace'],
              yieldTag: 'chitin_plate',
              itemId: 'chitin_plate_scrap',
              count: 2
            }
          ]
        }
      }
    };

    let state = buildGameState(campaign);
    const playerId = getPlayerEntityId(state)!;
    const [s1, beetleId] = spawnEntity(state, 'beetle', 4, 4);
    const [s2, wispId] = spawnEntity(s1, 'wisp', 5, 4);
    state = s2;

    expect(deriveHarvestableCorpseTags(state, beetleId)).toContain('chitin_plate');
    const beetleCorpse = spawnCorpseForSlainEntity(state, beetleId, 4, 4);
    expect(beetleCorpse.corpseEntityId).toBeDefined();
    const corpseComp = getComponent(beetleCorpse.state, beetleCorpse.corpseEntityId!, ComponentType.Corpse) as CorpseComponent;
    expect(corpseComp.decayTurn).toBe((state.globalTurn ?? 0) + 12);

    const wispCorpse = spawnCorpseForSlainEntity(beetleCorpse.state, wispId, 5, 4);
    expect(wispCorpse.corpseEntityId).toBeUndefined();

    const harvested = harvestCorpseTag(wispCorpse.state, playerId, beetleCorpse.corpseEntityId!, 'chitin_plate');
    expect(harvested.success).toBe(true);
    const playerInv = getComponent(harvested.state, playerId, ComponentType.Inventory) as InventoryComponent;
    const harvestedScraps = playerInv.items.filter(
      (itemId) => getComponent(harvested.state, itemId, ComponentType.Item)?.itemId === 'chitin_plate_scrap'
    );
    expect(harvestedScraps.length).toBe(2);

    // Advance globalTurn past decayTurn and tick decay -> corpse removed!
    const decayed = tickCorpseDecay({ ...harvested.state, globalTurn: corpseComp.decayTurn + 1 });
    const updatedCorpse = getComponent(decayed, beetleCorpse.corpseEntityId!, ComponentType.Corpse) as
      | CorpseComponent
      | undefined;
    expect(updatedCorpse).toBeUndefined();
  });

  test('8. Declarative campaign.languages registry and illiterate written-dialogue obfuscation', () => {
    const base = createBlankSlateCampaign('classic');
    const campaign: CampaignData = {
      ...base,
      languages: {
        star_cant: {
          id: 'star_cant',
          displayName: 'Astral Star-Cant',
          script: 'celestial',
          requiresLiteracyForWritten: true
        }
      }
    };

    const registry = resolveLanguageRegistry(campaign);
    expect(registry.star_cant?.displayName).toBe('Astral Star-Cant');
    expect(getLanguageDisplayName('star_cant', campaign)).toBe('Astral Star-Cant');

    let state = buildGameState(campaign);
    const playerId = getPlayerEntityId(state)!;
    const actor = getComponent(state, playerId, ComponentType.Actor) as ActorComponent;
    state = addComponent(state, playerId, {
      ...actor,
      languages: ['common', 'star_cant'],
      illiterate: true
    });

    expect(evaluateActorLiteracy(state, playerId)).toBe(false);
    const spoken = evaluateActorDialogueComprehension(state, playerId, playerId, 'star_cant', undefined, undefined, {
      isWritten: false
    });
    const written = evaluateActorDialogueComprehension(state, playerId, playerId, 'star_cant', undefined, undefined, {
      isWritten: true
    });
    expect(spoken.understood).toBe(true);
    expect(written.understood).toBe(false);
  });

  test('9. Declarative scheduleActivityKinds & authored weight tie-breaker at equal specificity', () => {
    const base = createBlankSlateCampaign('classic');
    const campaign: CampaignData = {
      ...base,
      scheduleActivityKinds: {
        stargaze: {
          id: 'stargaze',
          label: 'Stargaze',
          defaultPlaceTag: 'place:observatory'
        }
      }
    };

    expect(defaultPlaceTagForActivity('stargaze', campaign)).toBe('place:observatory');

    let state = buildGameState(campaign);
    const playerId = getPlayerEntityId(state)!;
    const schedule: ScheduleComponent = {
      type: ComponentType.Schedule,
      boundPlaces: {},
      customBlocks: [
        { startHour: 0, endHour: 24, activity: 'patrol', weight: 1 },
        { startHour: 0, endHour: 24, activity: 'stargaze', weight: 5 }
      ]
    };
    state = addComponent(state, playerId, schedule);
    const active = resolveActiveScheduleBlock(state, schedule);
    expect(active?.activity).toBe('stargaze');
  });

  test('10. Custom utilityConsiderations & unified legacy-priority decision trace', () => {
    registerUtilityConsiderationEvaluator('custom_always_high', () => 0.92);

    const base = createBlankSlateCampaign('classic');
    const campaign: CampaignData = {
      ...base,
      utilityConsiderations: {
        custom_always_high: {
          id: 'custom_always_high',
          label: 'Custom Always High',
          evaluatorKind: 'custom_handler'
        }
      },
      ai: {
        ...base.ai,
        legacy_tracer: {
          id: 'legacy_tracer',
          behaviors: [{ behaviorId: 'wander', utilityWeight: 50 }]
        }
      },
      entities: {
        ...base.entities,
        scout: {
          id: 'scout',
          name: 'Scout',
          glyph: 's',
          fg: '#0f0',
          bg: '#000',
          isActor: true,
          fighter: { maxHp: 12, attack: 2, defense: 1, xpGiven: 10 },
          speed: 100,
          faction: 'monsters',
          ai: { profileId: 'legacy_tracer' }
        }
      }
    };

    expect(convertLegacyPriorityBehaviorToUtilityScore({ behaviorId: 'wander' }, 0, 1)).toBeGreaterThan(0);
    const state = buildGameState(campaign);
    const [s1, scoutId] = spawnEntity(state, 'scout', 4, 4);
    const result = processAITurn(s1, scoutId);
    const aiComp = getComponent(result.state, scoutId, ComponentType.AI);
    expect(aiComp).toBeDefined();
  });

  test('11. runDungeonGenerationPipeline stage ordering contract', () => {
    const campaign = loadCampaignFromDisk('default');
    const areaDef = campaign.areas[campaign.rules.map.startingAreaId]!;
    const palette = {
      wall: 'stone_wall',
      floor: 'stone_floor',
      door: 'wooden_door',
      corridor: 'stone_floor'
    };
    const result = runDungeonGenerationPipeline(areaDef, 40, 30, palette, campaign.rules.map, {
      orderedStages: [...DEFAULT_DUNGEON_GENERATION_STAGES]
    });

    expect(result.report.executedStages).toEqual([...DEFAULT_DUNGEON_GENERATION_STAGES]);
    expect(result.tiles.length).toBe(40 * 30);
  });

  test('12-13. Material-driven durability tool tags and isMaterialMetallic (custom non-metal chitin)', () => {
    const campaign = loadCampaignFromDisk('default');
    const state = buildGameState(campaign);

    const chitinDef = resolveMaterialDefinition(state, 'chitin');
    expect(chitinDef).toBeDefined();
    expect(chitinDef?.isMetal).toBe(false);
    expect(isMaterialMetallic(state, 'chitin')).toBe(false);
    expect(isMaterialMetallic(state, 'steel')).toBe(true);
    expect(isMaterialMetallic(state, 'darkwood')).toBe(false);

    const repairTags = resolveDurabilityToolTags(state, 'repair', 'chitin');
    expect(repairTags).toContain('repair_tool');
    const cfg = resolveDurabilityConfig(state);
    expect(typeof cfg.ruinedIsRepairable).toBe('boolean');
  });

  test('14. Declarative actor vs item resourcePools namespacing and bulk time pool refresh', () => {
    const base = createBlankSlateCampaign('classic');
    const campaign: CampaignData = {
      ...base,
      entities: {
        ...base.entities,
        monk_npc: {
          id: 'monk_npc',
          name: 'Monk',
          glyph: 'm',
          fg: '#ff0',
          bg: '#000',
          isActor: true,
          fighter: { maxHp: 20, attack: 4, defense: 2, xpGiven: 25 },
          speed: 100,
          faction: 'neutral',
          equipmentSlots: ['neck'],
          inventoryConfig: { baseCapacity: 10 },
          resourcePools: {
            ki_focus: { max: 5, refreshCycle: 'rest_8h' }
          }
        }
      },
      items: {
        ...base.items,
        sun_amulet: {
          id: 'sun_amulet',
          name: 'Sun Amulet',
          description: 'Stores daily charges',
          glyph: '"',
          fg: '#ff0',
          bg: '#000',
          slot: 'neck',
          resourcePools: {
            ki_focus: { max: 2, refreshCycle: 'rest_8h' }
          }
        }
      }
    };

    let state = buildGameState(campaign);
    const [s1, monkId] = spawnEntity(state, 'monk_npc', 4, 4);
    state = s1;

    // Actor pool exists under actor:ki_focus
    const actorPool = resolveResourcePoolEntry(state, monkId, 'ki_focus');
    expect(actorPool?.entry.max).toBe(5);

    // Grant & equip item with identically named pool -> must NOT collide with actor pool!
    const granted = grantAndEquipItemToActor(state, monkId, 'sun_amulet');
    state = granted.state;
    const itemId = granted.itemEntityId!;

    const itemPool = resolveResourcePoolEntry(state, itemId, 'ki_focus');
    expect(itemPool?.entry.max).toBe(2);

    // Consume from actor pool and item pool independently
    state = consumeResourcePool(state, monkId, 'ki_focus', 3).state;
    state = consumeResourcePool(state, itemId, 'ki_focus', 2).state;
    expect(resolveResourcePoolEntry(state, monkId, 'ki_focus')?.entry.current).toBe(2);
    expect(resolveResourcePoolEntry(state, itemId, 'ki_focus')?.entry.current).toBe(0);

    // Direct refresh helper restores both actor + equipped item pools cleanly
    state = refreshActorAndEquipmentResourcePools(state, monkId, 'rest_8h');
    expect(resolveResourcePoolEntry(state, monkId, 'ki_focus')?.entry.current).toBe(5);
    expect(resolveResourcePoolEntry(state, itemId, 'ki_focus')?.entry.current).toBe(2);

    // Consume again and advance >24h via advanceWorldTimeBulk -> auto-refreshes rest_8h pools!
    state = consumeResourcePool(state, monkId, 'ki_focus', 4).state;
    const bulkRes = advanceWorldTimeBulk(state, 15000);
    const refreshedActorPools = getComponent(bulkRes.state, monkId, ComponentType.ResourcePool) as
      | ResourcePoolComponent
      | undefined;
    expect(refreshedActorPools).toBeDefined();
    expect(resolveResourcePoolEntry(bulkRes.state, monkId, 'ki_focus')?.entry.current).toBe(5);
  });
});
