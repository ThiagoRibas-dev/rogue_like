import { describe, expect, test } from 'bun:test';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { deserializeGameState, serializeGameState } from '../../src/core/save.ts';
import { createBlankSlateCampaign } from '../../src/editor/blank_slate_campaign.ts';
import { validateTriggers } from '../../src/editor/validator/trigger.validator.ts';
import {
  advanceActorBreathByTurns,
  DEFAULT_MAX_BREATH_TURNS,
  DROWNING_SUFFOCATION_DAMAGE,
  resolveEntityBreathProfile,
  resolveEntityMaxBreathTurns,
  setActorSubmersionState
} from '../../src/systems/breath.system.ts';
import {
  applyIdentityMask,
  evaluateDisguiseSuspicion,
  SPOT_BEATS_DISGUISE_SUSPICION_GAIN
} from '../../src/systems/disguise.system.ts';
import { runActorTurnStart } from '../../src/systems/lifecycle.system.ts';
import {
  projectActorStanceSelfTags,
  resolveActiveStanceInGroup,
  resolveCampaignStanceGroupOptions,
  toggleActorCampaignStance,
  updateActorTacticalDoctrine,
  validateTacticalDoctrineComponent
} from '../../src/systems/stance.system.ts';
import {
  applyConsequence,
  evaluateCondition,
  processGlobalTriggers
} from '../../src/systems/trigger.system.ts';
import type { CampaignData } from '../../src/types/campaign.types.ts';
import {
  ComponentType,
  type BreathComponent,
  type DamageComponent,
  type IdentityMaskComponent,
  type MemoryComponent,
  type PositionComponent,
  type TacticalDoctrineComponent
} from '../../src/types/components.types.ts';
import { GameEventType } from '../../src/types/events.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import type { TriggerDefinition } from '../../src/types/trigger.types.ts';
import { InvalidPersistedComponentError } from '../../src/utils/save_errors.ts';
import { buildOpenArenaState } from '../_helpers/fixtures.ts';

describe('Milestone 219 — Track D2: Declarative Configuration & Schema Contracts', () => {
  test('console:declarative-breath-configuration overrides max breath and drowning damage from campaign rules and falls back to Console defaults', () => {
    const base = createBlankSlateCampaign('classic');
    const { state: defaultState, playerId: defaultPlayer } = buildOpenArenaState(base, {
      width: 10,
      height: 10,
      playerX: 4,
      playerY: 4
    });

    // Unconfigured campaign preserves Console defaults (20 turns, 999 suffocation damage)
    expect(resolveEntityMaxBreathTurns(defaultState, defaultPlayer)).toBe(DEFAULT_MAX_BREATH_TURNS);
    expect(resolveEntityBreathProfile(defaultState, defaultPlayer).suffocationDamage).toBe(DROWNING_SUFFOCATION_DAMAGE);

    // Campaign declaring custom breath rules overrides Console defaults cleanly
    const customCampaign: CampaignData = {
      ...base,
      rules: {
        ...base.rules,
        breath: {
          defaultMaxBreathTurns: 5,
          defaultSuffocationDamage: 37,
          lowAirWarningTurns: 2,
          submersionThresholdTurns: 1
        }
      }
    };
    const customArena = buildOpenArenaState(customCampaign, { width: 10, height: 10, playerX: 4, playerY: 4 });
    let customState = customArena.state;
    const playerId = customArena.playerId;

    expect(resolveEntityMaxBreathTurns(customState, playerId)).toBe(5);
    customState = setActorSubmersionState(customState, playerId, true);
    const breath = getComponent(customState, playerId, ComponentType.Breath) as BreathComponent;
    expect(breath.maxTurns).toBe(6); // 5 maxBreathTurns + 1 submersionThresholdTurns

    // Exhaust all 6 turns -> suffocation damage equals declared 37 (not hardcoded 999)
    customState = advanceActorBreathByTurns(customState, playerId, 6);
    const dmg = getComponent(customState, playerId, ComponentType.Damage) as DamageComponent;
    expect(dmg.instances.some((i) => i.amount === 37 && i.tags.includes('drowning'))).toBe(true);
  });

  test('console:declarative-condition-predicate-registry resolves data-only predicates/consequences and dependency-ordered triggers regardless of array order', async () => {
    const base = createBlankSlateCampaign('classic');

    // Author second trigger FIRST in the array, declaring dependsOnTriggerIds: ['trig_first']
    const trigSecond: TriggerDefinition = {
      id: 'trig_second',
      eventType: GameEventType.ItemPickedUp,
      dependsOnTriggerIds: ['trig_first'],
      conditions: [
        {
          type: 'custom_predicate',
          predicateId: 'has_ritual_mark',
          params: { stage: 'phase_one' }
        }
      ],
      consequences: [
        {
          type: 'custom_consequence',
          consequenceId: 'record_ritual_stage',
          params: { stage: 'phase_two' }
        }
      ]
    };

    const trigFirst: TriggerDefinition = {
      id: 'trig_first',
      eventType: GameEventType.ItemPickedUp,
      conditions: [{ type: 'is_player' }],
      consequences: [
        {
          type: 'custom_consequence',
          consequenceId: 'record_ritual_stage',
          params: { stage: 'phase_one' }
        }
      ]
    };

    const campaign: CampaignData = {
      ...base,
      triggerPredicates: {
        has_ritual_mark: {
          id: 'has_ritual_mark',
          requiredFacts: ['ritual_{{stage}}'],
          subjectRequiredTags: ['chosen_vessel']
        }
      },
      triggerConsequences: {
        record_ritual_stage: {
          id: 'record_ritual_stage',
          actions: [],
          setFacts: ['ritual_{{stage}}'],
          logMessage: 'Ritual progressed to {{stage}}.'
        }
      },
      triggers: {
        trig_second: trigSecond,
        trig_first: trigFirst
      },
      // Deliberately place trig_second BEFORE trig_first in the raw bucket
      triggerBuckets: {
        [GameEventType.ItemPickedUp]: [trigSecond, trigFirst]
      }
    };

    const arena = buildOpenArenaState(campaign, { width: 10, height: 10, playerX: 4, playerY: 4 });
    let state = arena.state;
    const playerId = arena.playerId;
    state = addComponent(state, playerId, {
      type: ComponentType.Tags,
      tags: ['chosen_vessel']
    });

    const pickupEvent = {
      type: GameEventType.ItemPickedUp,
      entityId: playerId,
      itemId: 999 as EntityId
    };

    // Direct data-only predicate & consequence evaluation
    expect(
      evaluateCondition(state, pickupEvent, {
        type: 'custom_predicate',
        predicateId: 'has_ritual_mark',
        params: { stage: 'direct' }
      })
    ).toBe(false);

    const afterDirectCons = applyConsequence(state, pickupEvent, {
      type: 'custom_consequence',
      consequenceId: 'record_ritual_stage',
      params: { stage: 'direct' }
    });
    expect(
      evaluateCondition(afterDirectCons, pickupEvent, {
        type: 'custom_predicate',
        predicateId: 'has_ritual_mark',
        params: { stage: 'direct' }
      })
    ).toBe(true);

    // Dependency-ordered trigger pass runs trig_first BEFORE trig_second even though trig_second came first in bucket
    const stateWithEvent: GameState = {
      ...state,
      events: [pickupEvent]
    };
    const { state: processed } = processGlobalTriggers(stateWithEvent, 0);
    const mem = getComponent(processed, playerId, ComponentType.Memory) as MemoryComponent;
    expect(mem.facts).toContain('ritual_phase_one');
    expect(mem.facts).toContain('ritual_phase_two');

    // Static validator detects explicit dependsOnTriggerIds cycle
    const cyclicCampaign: CampaignData = {
      ...campaign,
      triggers: {
        cyc_a: {
          id: 'cyc_a',
          eventType: GameEventType.ItemPickedUp,
          dependsOnTriggerIds: ['cyc_b'],
          conditions: [],
          consequences: []
        },
        cyc_b: {
          id: 'cyc_b',
          eventType: GameEventType.ItemPickedUp,
          dependsOnTriggerIds: ['cyc_a'],
          conditions: [],
          consequences: []
        }
      }
    };
    const errors = await validateTriggers(cyclicCampaign);
    expect(errors.some((e) => e.message.includes('Cyclic dependsOnTriggerIds'))).toBe(true);
  });

  test('console:declarative-stance-and-doctrine-schema honors campaign-declared exclusive stance groups and validates persisted TacticalDoctrineComponent', () => {
    const base = createBlankSlateCampaign('classic');
    const campaign: CampaignData = {
      ...base,
      stanceGroups: {
        phalanx_formation: {
          id: 'phalanx_formation',
          label: 'Phalanx Formation',
          exclusive: true,
          allowDeselect: false,
          options: [
            {
              id: 'shield_wall',
              label: 'Shield Wall',
              grantsSelfTag: 'stance:shield_wall_guard',
              grantsSelfTags: ['formation:anchored'],
              isDefaultInGroup: true
            },
            {
              id: 'pike_advance',
              label: 'Pike Advance',
              grantsSelfTag: 'stance:pike_reach',
              grantsSelfTags: ['formation:spearhead']
            }
          ]
        }
      }
    };

    const arena = buildOpenArenaState(campaign, { width: 10, height: 10, playerX: 4, playerY: 4 });
    let state = arena.state;
    const playerId = arena.playerId;

    // Default option projects automatically before any explicit toggle
    const groupOpts = resolveCampaignStanceGroupOptions(campaign, 'phalanx_formation');
    expect(resolveActiveStanceInGroup(undefined, 'phalanx_formation', groupOpts)).toBe('shield_wall');
    expect(projectActorStanceSelfTags(state, playerId)).toEqual(
      expect.arrayContaining(['stance:phalanx_formation:shield_wall', 'stance:shield_wall_guard', 'formation:anchored'])
    );

    // Toggle to pike_advance -> replaces shield_wall exclusively and projects new tags
    state = toggleActorCampaignStance(state, playerId, 'phalanx_formation', 'pike_advance');
    const tagsAfterToggle = projectActorStanceSelfTags(state, playerId);
    expect(tagsAfterToggle).toContain('stance:phalanx_formation:pike_advance');
    expect(tagsAfterToggle).toContain('stance:pike_reach');
    expect(tagsAfterToggle).toContain('formation:spearhead');
    expect(tagsAfterToggle).not.toContain('stance:shield_wall_guard');

    // Attempt to toggle an undeclared stance ID -> rejected cleanly without mutating active stance
    const unchanged = toggleActorCampaignStance(state, playerId, 'phalanx_formation', 'not_in_group');
    expect(unchanged).toBe(state);

    // Update dials and round-trip through save/load -> validated cleanly
    state = updateActorTacticalDoctrine(state, playerId, {
      powerAttackAmount: 3,
      fightingDefensively: true,
      gripMode: 'two_handed'
    });
    const serialized = serializeGameState(state);
    const reloaded = deserializeGameState(serialized, campaign);
    const reloadedDoctrine = getComponent(reloaded, playerId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent;
    expect(reloadedDoctrine.powerAttackAmount).toBe(3);
    expect(reloadedDoctrine.gripMode).toBe('two_handed');
    expect(reloadedDoctrine.activeStanceGroups?.['phalanx_formation']).toEqual(['pike_advance']);
    expect(validateTacticalDoctrineComponent(reloadedDoctrine, campaign).valid).toBe(true);

    // Corrupted persisted TacticalDoctrineComponent (negative powerAttackAmount or unknown stance) fails load validation
    const corruptedBadDial = structuredClone(serialized);
    const playerEntry = corruptedBadDial.components.find(([id]) => id === playerId)!;
    (playerEntry[1][ComponentType.TacticalDoctrine] as Record<string, unknown>)['powerAttackAmount'] = -5;
    expect(() => deserializeGameState(corruptedBadDial, campaign)).toThrow(InvalidPersistedComponentError);

    const corruptedBadStance = structuredClone(serialized);
    const playerEntry2 = corruptedBadStance.components.find(([id]) => id === playerId)!;
    (playerEntry2[1][ComponentType.TacticalDoctrine] as Record<string, unknown>)['activeStanceGroups'] = {
      phalanx_formation: ['bogus_stance']
    };
    expect(() => deserializeGameState(corruptedBadStance, campaign)).toThrow(InvalidPersistedComponentError);
  });

  test('console:declarative-disguise-modifier-hooks applies campaign observer modifiers and decays suspicion when out of scrutiny', () => {
    const base = createBlankSlateCampaign('classic');
    const campaign: CampaignData = {
      ...base,
      rules: {
        ...base.rules,
        disguise: {
          maxSuspicion: 120,
          scrutinyRadiusTiles: 3,
          baseSuspicionGain: 40,
          familiarityBonus: 4,
          decayPerTurn: 10,
          observerModifiers: [
            {
              id: 'inquisitor_eye',
              matchObserverTagsAny: ['inquisitor'],
              spotBonus: 6,
              suspicionGainBonus: 15,
              suspicionGainMultiplier: 1.5,
              scrutinyRadiusBonus: 2
            }
          ]
        }
      }
    };

    const arena = buildOpenArenaState(campaign, { width: 20, height: 20, playerX: 5, playerY: 5 });
    let state = arena.state;
    const playerId = arena.playerId;

    // Spawn an inquisitor observer belonging to the impersonated 'monsters' faction at distance 4
    // (outside base radius 3, but inside modified radius 3 + 2 = 5!)
    let inquisitorId: EntityId;
    [state, inquisitorId] = spawnEntity(state, 'goblin', 9, 5);
    state = addComponent(state, inquisitorId, {
      type: ComponentType.Tags,
      tags: ['inquisitor']
    });

    // Apply disguise -> inherits campaign maxSuspicion (120)
    state = applyIdentityMask(state, playerId, 'monsters', 15);
    const mask0 = getComponent(state, playerId, ComponentType.IdentityMask) as IdentityMaskComponent;
    expect(mask0.maxSuspicion).toBe(120);

    // Evaluate scrutiny: forced roll 10 + familiarity 4 + spotBonus 6 = 20 > 15 -> gain = round((40 + 15) * 1.5) = 83
    // Strictly faster than default 50!
    const evalRes = evaluateDisguiseSuspicion(state, playerId, { forcedObserverSpotRoll: 10 });
    expect(evalRes.blown).toBe(false);
    expect(evalRes.suspicion).toBe(83);
    expect(evalRes.suspicion).toBeGreaterThan(SPOT_BEATS_DISGUISE_SUSPICION_GAIN);
    state = evalRes.state;

    // While still within scrutiny radius (distance 4 <= 5), turn start does NOT decay suspicion
    state = runActorTurnStart(state, playerId);
    expect((getComponent(state, playerId, ComponentType.IdentityMask) as IdentityMaskComponent).suspicion).toBe(83);

    // Move out of scrutiny radius (to x=1, distance 8 > 5) and advance 3 turns -> suspicion decays by 30 (83 -> 53)
    state = addComponent(state, playerId, { type: ComponentType.Position, x: 1, y: 5 } as PositionComponent);
    state = runActorTurnStart(state, playerId);
    state = runActorTurnStart(state, playerId);
    state = runActorTurnStart(state, playerId);

    const decayedMask = getComponent(state, playerId, ComponentType.IdentityMask) as IdentityMaskComponent;
    expect(decayedMask.suspicion).toBe(53);
    expect(decayedMask.suspicion).toBeLessThan(83);
  });
});
