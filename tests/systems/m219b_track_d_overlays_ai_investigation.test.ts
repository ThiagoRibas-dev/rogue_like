import { describe, expect, test } from 'bun:test';
import { addComponent, getComponent, getPlayerEntityId } from '../../src/core/ecs/ecs_core.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { deserializeGameState, serializeGameState } from '../../src/core/save.ts';
import { createBlankSlateCampaign } from '../../src/editor/blank_slate_campaign.ts';
import { processAITurn, registerAIBehaviorHandler } from '../../src/systems/ai.system.ts';
import { resolveDamageAreaEffect, resolveDamageNearestEffect } from '../../src/systems/effects/spatial_effects.ts';
import {
  claimEquipmentSlotOverlayLocks,
  isEquipmentSlotBlocked,
  resolveSlotOverlayOwners
} from '../../src/systems/inventory/equipment_slots.ts';
import { evaluateInventoryCapacity, grantItemToActorInventory } from '../../src/systems/inventory.system.ts';
import {
  processInvestigationEvents,
  registerInvestigationEventExtractor
} from '../../src/systems/investigation.system.ts';
import {
  deliverPendingKnowledgeToArea,
  matchesKnowledgeRecipientFilter
} from '../../src/systems/knowledge.system.ts';
import {
  resolveInspirationKinds,
  resolveMentalBreakKinds
} from '../../src/systems/psychology/thoughts.system.ts';
import type { CampaignData } from '../../src/types/campaign.types.ts';
import {
  ComponentType,
  type AIComponent,
  type DamageComponent,
  type EquipmentComponent,
  type InventoryComponent,
  type MemoryComponent
} from '../../src/types/components.types.ts';
import { GameEventType } from '../../src/types/events.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { buildGameState } from '../_helpers/fixtures.ts';

describe('M219B Track D — Overlays, Inventory Overflow, Spatial Filters, AI & Investigation (7 Gaps)', () => {
  test('1-2. Slot overlay owner conflict resolution, locked slot excluded from capacity, and inventory overflow report', () => {
    const base = createBlankSlateCampaign('classic');
    const campaign: CampaignData = {
      ...base,
      slotOverlayOwners: {
        'polymorph:': { prefix: 'polymorph:', label: 'Polymorph', priority: 100, allowStacking: false },
        'chakra:': { prefix: 'chakra:', label: 'Chakra Bind', priority: 50, allowStacking: false }
      },
      items: {
        ...base.items,
        pack_bag: {
          id: 'pack_bag',
          name: 'Pack Bag',
          description: 'Adds carry slots',
          glyph: 'B',
          fg: '#963',
          bg: '#000',
          equippable: {
            slot: 'back',
            carryBonus: 10
          }
        },
        pebble: {
          id: 'pebble',
          name: 'Pebble',
          description: 'Small stone',
          glyph: '.',
          fg: '#888',
          bg: '#000'
        }
      }
    };

    expect(resolveSlotOverlayOwners(campaign)['polymorph:']?.priority).toBe(100);

    let state = buildGameState(campaign);
    const playerId = getPlayerEntityId(state)!;

    // Ensure player has a back slot and equip pack_bag on it
    const granted = grantItemToActorInventory(state, playerId, 'pack_bag');
    state = granted.state;
    const eqBefore = getComponent(state, playerId, ComponentType.Equipment) as EquipmentComponent;
    const hasBack = eqBefore.slots.some((s) => s.slotType === 'back');
    const slotsWithBack = hasBack
      ? eqBefore.slots.map((s) => (s.slotType === 'back' ? { ...s, equippedItem: granted.grantedItemEntityIds[0]! } : s))
      : [
          ...eqBefore.slots,
          { id: 'back_0', slotType: 'back', equippedItem: granted.grantedItemEntityIds[0]! }
        ];
    state = addComponent(state, playerId, { ...eqBefore, slots: slotsWithBack });
    const capUnlocked = evaluateInventoryCapacity(state, playerId).maxSlots;

    // Claim overlay lock with higher priority ('polymorph:') then try lower priority ('chakra:') -> conflict!
    const lockRes1 = claimEquipmentSlotOverlayLocks(state, playerId, 'polymorph:', { back: 'polymorph:wolf' });
    expect(lockRes1.conflicts.length).toBe(0);
    const lockRes2 = claimEquipmentSlotOverlayLocks(lockRes1.state, playerId, 'chakra:', { back: 'chakra:back_seal' });
    expect(lockRes2.conflicts.length).toBe(1);
    state = lockRes2.state;

    const eqAfter = getComponent(state, playerId, ComponentType.Equipment) as EquipmentComponent;
    const lockedBack = eqAfter.slots.find((s) => s.slotType === 'back');
    expect(lockedBack !== undefined && isEquipmentSlotBlocked(lockedBack)).toBe(true);
    const capLocked = evaluateInventoryCapacity(state, playerId).maxSlots;
    expect(capLocked).toBeLessThan(capUnlocked);

    // Fill inventory to capacity (1) and verify overflowReport + InventoryOverflow event
    state = addComponent(state, playerId, {
      type: ComponentType.Inventory,
      baseCapacity: 1,
      items: []
    } as InventoryComponent);
    const first = grantItemToActorInventory(state, playerId, 'pebble');
    expect(first.overflowReport).toBeUndefined();
    const overflow = grantItemToActorInventory(first.state, playerId, 'pebble');
    expect(overflow.overflowReport).toBeDefined();
    expect(overflow.overflowReport?.droppedCount).toBe(1);
    expect(overflow.state.events.some((e) => e.type === GameEventType.InventoryOverflow)).toBe(true);
  });

  test('3. resolveDamageNearestEffect & resolveDamageAreaEffect honor targetFilters SPOC', () => {
    const base = createBlankSlateCampaign('classic');
    const campaign: CampaignData = {
      ...base,
      entities: {
        ...base.entities,
        skeleton: {
          id: 'skeleton',
          name: 'Skeleton',
          glyph: 's',
          fg: '#fff',
          bg: '#000',
          isActor: true,
          fighter: { maxHp: 20, attack: 3, defense: 1, xpGiven: 15 },
          speed: 100,
          faction: 'monsters',
          tags: ['type:undead']
        },
        orc: {
          id: 'orc',
          name: 'Orc',
          glyph: 'o',
          fg: '#0a0',
          bg: '#000',
          isActor: true,
          fighter: { maxHp: 20, attack: 3, defense: 1, xpGiven: 15 },
          speed: 100,
          faction: 'monsters',
          tags: ['type:humanoid']
        }
      }
    };

    let state = buildGameState(campaign);
    const playerId = getPlayerEntityId(state)!;
    const pPos = getComponent(state, playerId, ComponentType.Position)!;
    const [s1, skelId] = spawnEntity(state, 'skeleton', pPos.x + 2, pPos.y);
    const [s2, orcId] = spawnEntity(s1, 'orc', pPos.x + 1, pPos.y);
    state = s2;

    // Target nearest undead only -> skips closer orc and hits skeleton!
    const nearestState = resolveDamageNearestEffect(state, playerId, {
      type: 'damage_nearest',
      value: 6,
      range: 4,
      message: 'Bolt hits {target} for {value}!',
      targetFilters: { requireTags: ['type:undead'] }
    });
    expect(getComponent(nearestState, skelId, ComponentType.Damage)).toBeDefined();
    expect(getComponent(nearestState, orcId, ComponentType.Damage)).toBeUndefined();

    // Area damage excluding undead -> hits orc, skips skeleton!
    const areaState = resolveDamageAreaEffect(state, playerId, {
      type: 'damage_area',
      value: 5,
      radius: 4,
      message: 'Blast hits {target} for {value}!',
      targetFilters: { excludeTags: ['type:undead'] }
    });
    const orcDmg = getComponent(areaState, orcId, ComponentType.Damage) as DamageComponent | undefined;
    expect(orcDmg?.instances.length).toBeGreaterThan(0);
    expect(getComponent(areaState, skelId, ComponentType.Damage)).toBeUndefined();
  });

  test('4-6. Open registerAIBehaviorHandler, mentalBreakKinds/inspirationKinds taxonomy, and save/load AIComponent.lastUtilitySnapshot', () => {
    registerAIBehaviorHandler('custom_salute', (state, entityId) => ({
      intent: {
        type: IntentType.Wait,
        entityId
      },
      state
    }));

    const base = createBlankSlateCampaign('classic');
    const campaign: CampaignData = {
      ...base,
      mentalBreakKinds: {
        melancholy_fugue: {
          id: 'melancholy_fugue',
          label: 'Melancholy Fugue',
          category: 'withdraw',
          durationTurns: 25
        }
      },
      inspirationKinds: {
        arcane_epiphany: {
          id: 'arcane_epiphany',
          label: 'Arcane Epiphany',
          category: 'craft',
          durationTurns: 30
        }
      },
      ai: {
        ...base.ai,
        saluter_profile: {
          id: 'saluter_profile',
          behaviors: [{ behaviorId: 'custom_salute', utilityWeight: 100 }]
        }
      },
      entities: {
        ...base.entities,
        sentinel: {
          id: 'sentinel',
          name: 'Sentinel',
          glyph: 'S',
          fg: '#0ff',
          bg: '#000',
          isActor: true,
          fighter: { maxHp: 20, attack: 4, defense: 2, xpGiven: 20 },
          speed: 100,
          faction: 'neutral',
          ai: { profileId: 'saluter_profile' }
        }
      }
    };

    expect(resolveMentalBreakKinds(campaign).melancholy_fugue?.durationTurns).toBe(25);
    expect(resolveInspirationKinds(campaign).arcane_epiphany?.durationTurns).toBe(30);

    let state = buildGameState(campaign);
    const [s1, sentinelId] = spawnEntity(state, 'sentinel', 4, 4);
    const aiResult = processAITurn(s1, sentinelId);
    expect(aiResult.intent?.type).toBe(IntentType.Wait);
    state = aiResult.state;

    // Attach explicit utility snapshot and verify save/load preserves it
    const aiComp = getComponent(state, sentinelId, ComponentType.AI) as AIComponent;
    state = addComponent(state, sentinelId, {
      ...aiComp,
      lastUtilitySnapshot: {
        turn: 12,
        chosenBehaviorId: 'custom_salute',
        candidates: [
          {
            behaviorId: 'custom_salute',
            finalScore: 0.9,
            baseScore: 0.9,
            hysteresisApplied: 0,
            considerations: []
          }
        ]
      }
    });

    const serialized = serializeGameState(state);
    const loaded = deserializeGameState(serialized, campaign);
    const loadedAi = getComponent(loaded, sentinelId, ComponentType.AI) as AIComponent;
    expect(loadedAi.lastUtilitySnapshot?.chosenBehaviorId).toBe('custom_salute');
    expect(loadedAi.lastUtilitySnapshot?.turn).toBe(12);
  });

  test('7. Open registerInvestigationEventExtractor and recipient-filtered knowledge propagation', () => {
    const base = createBlankSlateCampaign('classic');
    const campaign: CampaignData = {
      ...base,
      entities: {
        ...base.entities,
        guard_npc: {
          id: 'guard_npc',
          name: 'Guard',
          glyph: 'G',
          fg: '#0af',
          bg: '#000',
          isActor: true,
          fighter: { maxHp: 20, attack: 4, defense: 2, xpGiven: 20 },
          speed: 100,
          faction: 'town',
          tags: ['city_watch'],
          memory: { knowledge: {} }
        },
        bandit_npc: {
          id: 'bandit_npc',
          name: 'Bandit',
          glyph: 'B',
          fg: '#f55',
          bg: '#000',
          isActor: true,
          fighter: { maxHp: 20, attack: 4, defense: 2, xpGiven: 20 },
          speed: 100,
          faction: 'monsters',
          tags: ['outlaw'],
          memory: { knowledge: {} }
        }
      }
    };

    let state = buildGameState(campaign);
    const playerId = getPlayerEntityId(state)!;
    // Ensure player has MemoryComponent for investigation board recording
    if (!getComponent(state, playerId, ComponentType.Memory)) {
      state = addComponent(state, playerId, {
        type: ComponentType.Memory,
        factionStandings: {},
        facts: [],
        grudges: [],
        knowledge: {}
      } as MemoryComponent);
    }
    const [s1, guardId] = spawnEntity(state, 'guard_npc', 3, 3);
    const [s2, banditId] = spawnEntity(s1, 'bandit_npc', 5, 3);
    state = s2;

    const unregister = registerInvestigationEventExtractor(GameEventType.EntityPromoted, (_s, ev) => {
      const entityId = (ev as { readonly entityId: typeof banditId }).entityId;
      return {
        knowledgeKey: `promoted:${entityId}`,
        knowledgeItem: {
          id: `promoted:${entityId}`,
          type: 'secret',
          description: 'Promoted suspect spotted!',
          tags: ['sighting']
        },
        implicateEntityIds: [entityId],
        message: 'Promoted suspect spotted!'
      };
    });

    try {
      state = {
        ...state,
        events: [
          ...state.events,
          {
            type: GameEventType.EntityPromoted,
            entityId: banditId,
            entityName: 'Bandit',
            newTitle: 'Warlord'
          }
        ]
      };
      state = processInvestigationEvents(state);
      expect(state.investigation.knownActors).toContain(banditId);
      const playerMem = getComponent(state, playerId, ComponentType.Memory) as MemoryComponent;
      expect(playerMem.knowledge?.[`promoted:${banditId}`]?.description).toBe('Promoted suspect spotted!');
    } finally {
      unregister();
    }

    // Knowledge recipient filtering: only 'town' faction with 'city_watch' tag receives secret watch memo
    const recipientFilter = { factionIds: ['town'], requiredTags: ['city_watch'] } as const;
    const guardComps = state.components.get(guardId)!;
    const banditComps = state.components.get(banditId)!;
    expect(matchesKnowledgeRecipientFilter(guardComps, recipientFilter)).toBe(true);
    expect(matchesKnowledgeRecipientFilter(banditComps, recipientFilter)).toBe(false);

    state = {
      ...state,
      pendingKnowledge: [
        {
          ruleId: 'watch_rule',
          knowledgeItem: {
            id: 'watch_secret_1',
            type: 'rumor',
            description: 'Bandits gathered at the old mill.',
            tags: ['watch']
          },
          sourceAreaId: state.currentAreaId,
          remainingDelay: 0,
          deliveredAreas: [],
          recipientFilter
        }
      ]
    };
    state = deliverPendingKnowledgeToArea(state, state.currentAreaId);
    const guardMem = getComponent(state, guardId, ComponentType.Memory) as MemoryComponent | undefined;
    const banditMem = getComponent(state, banditId, ComponentType.Memory) as MemoryComponent | undefined;
    expect(guardMem?.knowledge?.watch_secret_1?.id).toBe('watch_secret_1');
    expect(banditMem?.knowledge?.watch_secret_1).toBeUndefined();
  });
});
