import { describe, expect, test } from 'bun:test';
import { dispatchAction } from '../../src/actions/action.registry.ts';
import { WEEKDAY_ORDER } from '../../src/constants/schedule.constants.ts';
import { addComponent, getComponent, queryEntities } from '../../src/core/ecs/ecs_core.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { getRuleset, registerRuleset } from '../../src/rulesets/registry.ts';
import { processUseItemIntent } from '../../src/systems/effects.system.ts';
import { grantItemToActorInventory } from '../../src/systems/inventory.system.ts';
import { advanceLocalElapsedTimeByTurns, advanceWorldTimeBulk } from '../../src/systems/world_time_skip.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type FighterComponent,
  type InventoryComponent,
  type ItemComponent,
  type PositionComponent,
  type TagsComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import type { ActorControlContestRequest } from '../../src/types/ruleset.types.ts';
import { getTurnsPerDay } from '../../src/utils/duration.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function setupActivationCampaign() {
  const campaign = loadCampaignFromDisk('default', { deepClone: true });
  campaign.manifest = { ...campaign.manifest, id: 'm219-item-activation' };
  campaign.effects = {
    ...campaign.effects,
    daily_salve_heal: {
      id: 'daily_salve_heal',
      type: 'heal',
      value: 6,
      message: '{target} recovers {value} HP from {item}.',
      targetFilter: 'all'
    },
    weekly_charm_heal: {
      id: 'weekly_charm_heal',
      type: 'heal',
      value: 4,
      message: '{target} recovers {value} HP from {item}.',
      targetFilter: 'all',
      activationBudget: {
        period: 'week',
        maxUses: 1
      }
    },
    summon_hound_effect: {
      id: 'summon_hound_effect',
      type: 'spawn_actor_link',
      value: 1,
      message: '{item} calls forth {target}!',
      targetFilter: 'all',
      spawnActorLink: {
        entityTemplateId: 'summoned_hound_test',
        linkKind: 'summon',
        linkRole: 'summoned_ally',
        durationTurns: 5,
        oneAtATime: true,
        exclusiveGroupId: 'test_hound_bond',
        requiresControlContest: false
      }
    },
    bind_beast_effect: {
      id: 'bind_beast_effect',
      type: 'spawn_actor_link',
      value: 12,
      message: '{item} binds {target} to your will!',
      targetFilter: 'all',
      spawnActorLink: {
        linkKind: 'controlled_target',
        linkRole: 'thrall',
        durationTurns: 4,
        oneAtATime: true,
        exclusiveGroupId: 'test_control_bond',
        requiresControlContest: true,
        controlDifficulty: 10
      }
    }
  };
  campaign.entities = {
    ...campaign.entities,
    summoned_hound_test: {
      id: 'summoned_hound_test',
      name: 'Amber Hound',
      glyph: 'h',
      fg: '#ffaa33',
      bg: '#000000',
      isActor: true,
      speed: 100,
      fighter: { maxHp: 14, attack: 4, defense: 2, xpGiven: 15 },
      faction: 'neutral',
      ai: 'aggressive',
      tags: ['creature', 'summon']
    }
  };
  campaign.items = {
    ...campaign.items,
    daily_mend_talisman: {
      id: 'daily_mend_talisman',
      name: 'Daily Mend Talisman',
      char: '*',
      color: '#55ddff',
      weight: 1,
      value: 150,
      consumable: {
        effectId: 'daily_salve_heal'
      },
      activationBudget: {
        period: 'day',
        maxUses: 2
      },
      tags: ['talisman']
    },
    weekly_charm: {
      id: 'weekly_charm',
      name: 'Weekly Renewal Charm',
      char: '*',
      color: '#88ff88',
      weight: 1,
      value: 300,
      consumable: {
        effectId: 'weekly_charm_heal'
      },
      activationBudget: {
        period: 'week',
        maxUses: 1
      },
      tags: ['talisman']
    },
    amber_figurine: {
      id: 'amber_figurine',
      name: 'Amber Hound Figurine',
      char: '&',
      color: '#ffbb44',
      weight: 1,
      value: 500,
      consumable: {
        effectId: 'summon_hound_effect'
      },
      activationBudget: {
        period: 'day',
        maxUses: 2
      },
      tags: ['figurine', 'summon']
    },
    binding_rod: {
      id: 'binding_rod',
      name: 'Rod of Beast Binding',
      char: '/',
      color: '#cc77ff',
      weight: 2,
      value: 800,
      consumable: {
        effectId: 'bind_beast_effect'
      },
      activationBudget: {
        period: 'day',
        maxUses: 3
      },
      tags: ['rod']
    }
  };
  return campaign;
}

describe('Milestone 219 Track C2: Item Activation Budgets & Actor Composition Links', () => {
  test('limited-use item enforces calendar budget, refuses excess uses with a live reason, and restores after period rollover', () => {
    const campaign = setupActivationCampaign();
    let { state, playerId } = buildOpenArenaState(campaign);
    const pFighter = getComponent(state, playerId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, playerId, {
      ...pFighter,
      hp: Math.max(1, pFighter.maxHp - 15)
    });

    const granted = grantItemToActorInventory(state, playerId, 'daily_mend_talisman');
    state = granted.state;
    const talismanId = granted.grantedItemEntityIds[0]!;
    const inv = getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent;
    const itemIdx = inv.items.indexOf(talismanId);
    expect(itemIdx).toBeGreaterThanOrEqual(0);

    // 1st and 2nd uses succeed within 2/day budget without deleting the reusable talisman
    const use1 = processUseItemIntent(state, playerId, itemIdx);
    expect(use1.success).toBe(true);
    state = use1.state;
    expect((getComponent(state, talismanId, ComponentType.Item) as ItemComponent).activationBudget?.usesRemaining).toBe(1);

    const use2 = processUseItemIntent(state, playerId, itemIdx);
    expect(use2.success).toBe(true);
    state = use2.state;
    expect((getComponent(state, talismanId, ComponentType.Item) as ItemComponent).activationBudget?.usesRemaining).toBe(0);

    // 3rd use on same day is refused with a deterministic reason
    const use3 = processUseItemIntent(state, playerId, itemIdx);
    expect(use3.success).toBe(false);
    expect(use3.reason).toBeDefined();
    expect(use3.reason).toContain('2/day');
    state = use3.state;

    // Advance clock into the next day -> daily budget restores
    const turnsPerDay = getTurnsPerDay(state);
    const afterDay = advanceWorldTimeBulk(state, turnsPerDay, { skipRestAmbush: true, skipRestRegen: true });
    state = afterDay.state;

    const useAfterReset = processUseItemIntent(state, playerId, itemIdx);
    expect(useAfterReset.success).toBe(true);
    expect(
      (getComponent(useAfterReset.state, talismanId, ComponentType.Item) as ItemComponent).activationBudget
        ?.usesRemaining
    ).toBe(1);

    // Also verify weekly budget across days vs across full week rollover
    const grantedWeekly = grantItemToActorInventory(useAfterReset.state, playerId, 'weekly_charm');
    state = grantedWeekly.state;
    const weeklyId = grantedWeekly.grantedItemEntityIds[0]!;
    const weeklyIdx = (getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent).items.indexOf(
      weeklyId
    );
    const wUse1 = processUseItemIntent(state, playerId, weeklyIdx);
    expect(wUse1.success).toBe(true);
    state = advanceWorldTimeBulk(wUse1.state, turnsPerDay, { skipRestAmbush: true, skipRestRegen: true }).state;
    const wUseSameWeek = processUseItemIntent(state, playerId, weeklyIdx);
    expect(wUseSameWeek.success).toBe(false);
    expect(wUseSameWeek.reason).toContain('1/week');

    const remainingDaysInWeek = WEEKDAY_ORDER.length;
    state = advanceWorldTimeBulk(wUseSameWeek.state, turnsPerDay * remainingDaysInWeek, {
      skipRestAmbush: true,
      skipRestRegen: true
    }).state;
    const wUseNextWeek = processUseItemIntent(state, playerId, weeklyIdx);
    expect(wUseNextWeek.success).toBe(true);
  });

  test('same calendar activation budget mechanism governs UseAbility intents and restores on day rollover', () => {
    const campaign = setupActivationCampaign();
    let { state, playerId } = buildOpenArenaState(campaign);
    const pFighter = getComponent(state, playerId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, playerId, {
      ...pFighter,
      hp: Math.max(1, pFighter.maxHp - 12)
    });

    const abilityIntent = {
      type: IntentType.UseAbility,
      entityId: playerId,
      abilityName: 'Morning Grace',
      effectId: 'daily_salve_heal',
      activationBudget: {
        budgetId: 'ability_morning_grace',
        period: 'day',
        maxUses: 1
      }
    } as const;

    const firstCast = dispatchAction(state, abilityIntent);
    expect(firstCast.success).toBe(true);
    state = firstCast.state;

    const blockedCast = dispatchAction(state, abilityIntent);
    expect(blockedCast.success).toBe(false);
    state = blockedCast.state;

    const oneDayLater = advanceWorldTimeBulk(state, getTurnsPerDay(state), {
      skipRestAmbush: true,
      skipRestRegen: true
    });
    const refreshedCast = dispatchAction(oneDayLater.state, abilityIntent);
    expect(refreshedCast.success).toBe(true);
  });

  test('activating a summoning item spawns, links, advances, replaces one-at-a-time, and expires cleanly', () => {
    const campaign = setupActivationCampaign();
    let { state, playerId } = buildOpenArenaState(campaign);

    const granted = grantItemToActorInventory(state, playerId, 'amber_figurine');
    state = granted.state;
    const figId = granted.grantedItemEntityIds[0]!;
    const inv = getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent;
    const figIdx = inv.items.indexOf(figId);

    const summon1Res = processUseItemIntent(state, playerId, figIdx);
    expect(summon1Res.success).toBe(true);
    state = summon1Res.state;

    const linksAfter1 = queryEntities(state, [ComponentType.ControllerLink]);
    expect(linksAfter1.length).toBe(1);
    const firstSummonId = linksAfter1[0]!;
    const link1 = getComponent(state, firstSummonId, ComponentType.ControllerLink) as ControllerLinkComponent;
    expect(link1.controllerEntityId).toBe(playerId);
    expect(link1.tags).toContain('summon');
    expect(getComponent(state, firstSummonId, ComponentType.Actor)).toBeDefined();
    expect(getComponent(state, firstSummonId, ComponentType.Faction)?.factionId).toBe(
      getComponent(state, playerId, ComponentType.Faction)?.factionId
    );

    // Advance 1 turn -> summon still active
    state = advanceLocalElapsedTimeByTurns({ ...state, globalTurn: state.globalTurn + 1 }, 1);
    expect(state.entities).toContain(firstSummonId);

    // Second activation replaces first summon cleanly (oneAtATime)
    const summon2Res = processUseItemIntent(state, playerId, figIdx);
    expect(summon2Res.success).toBe(true);
    state = summon2Res.state;

    const linksAfter2 = queryEntities(state, [ComponentType.ControllerLink]);
    expect(linksAfter2.length).toBe(1);
    const secondSummonId = linksAfter2[0]!;
    expect(secondSummonId).not.toBe(firstSummonId);
    expect(state.entities).not.toContain(firstSummonId);

    // Advance past durationTurns (5) -> second summon expires and is removed deterministically
    const expiryTurn = state.globalTurn + 6;
    state = advanceLocalElapsedTimeByTurns({ ...state, globalTurn: expiryTurn }, 6);
    expect(state.entities).not.toContain(secondSummonId);
    expect(queryEntities(state, [ComponentType.ControllerLink]).length).toBe(0);
  });

  test('activating a controlling item delegates to RulesetContract.resolveActorControlContest and releases target on expiry', () => {
    const campaign = setupActivationCampaign();
    const baseClassic = getRuleset('classic');
    const observedRequests: ActorControlContestRequest[] = [];
    let forceOutcome = true;

    registerRuleset({
      ...baseClassic,
      resolveActorControlContest: (_state: GameState, req: ActorControlContestRequest) => {
        observedRequests.push(req);
        return {
          controlled: forceOutcome,
          durationTurns: 3,
          reason: forceOutcome ? 'Control asserted!' : 'The creature resists your binding!'
        };
      }
    });

    try {
      let { state, playerId } = buildOpenArenaState(campaign);
      const pPos = getComponent(state, playerId, ComponentType.Position) as PositionComponent;

      const [withBeast, beastId] = spawnEntity(
        state,
        'summoned_hound_test',
        pPos.x + 1,
        pPos.y,
        undefined,
        undefined,
        pPos.z ?? 0
      );
      state = withBeast;
      const grantedRod = grantItemToActorInventory(state, playerId, 'binding_rod');
      state = grantedRod.state;
      const rodId = grantedRod.grantedItemEntityIds[0]!;

      // Failed contest keeps beast unbound and marks unbound/hostile_summon tag without ControllerLink
      forceOutcome = false;
      const failRes = dispatchAction(state, {
        type: IntentType.Apply,
        entityId: playerId,
        verb: 'apply',
        target: { type: 'entity', entityId: beastId },
        toolEntityId: rodId
      });
      expect(failRes.success).toBe(true);
      state = failRes.state;
      expect(observedRequests.length).toBe(1);
      expect(observedRequests[0]?.targetEntityId).toBe(beastId);
      expect(getComponent(state, beastId, ComponentType.ControllerLink)).toBeUndefined();
      expect((getComponent(state, beastId, ComponentType.Tags) as TagsComponent)?.tags).toContain('unbound');

      // Succeeded contest attaches ControllerLinkComponent to existing beast
      forceOutcome = true;
      const passRes = dispatchAction(state, {
        type: IntentType.Apply,
        entityId: playerId,
        verb: 'apply',
        target: { type: 'entity', entityId: beastId },
        toolEntityId: rodId
      });
      expect(passRes.success).toBe(true);
      state = passRes.state;
      expect(observedRequests.length).toBe(2);
      const link = getComponent(state, beastId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
      expect(link).toBeDefined();
      expect(link?.controllerEntityId).toBe(playerId);
      expect(link?.tags).toContain('controlled_target');

      // Advancing past duration releases ControllerLinkComponent WITHOUT deleting the target actor
      state = advanceLocalElapsedTimeByTurns({ ...state, globalTurn: state.globalTurn + 4 }, 4);
      expect(state.entities).toContain(beastId);
      expect(getComponent(state, beastId, ComponentType.ControllerLink)).toBeUndefined();
    } finally {
      registerRuleset(baseClassic);
    }
  });
});
