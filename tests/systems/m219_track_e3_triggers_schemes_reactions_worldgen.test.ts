import { describe, expect, test } from 'bun:test';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as ROT from 'rot-js';

import { runFileLengthCheck } from '../../scripts/check-file-length.ts';
import {
  parseIncursionItemsText,
  parseIncursionMapsText,
  parseIncursionMonstersText
} from '../../scripts/data_importers/parse_incursion.ts';
import { parseNethackItemsText, parseNethackMonstersText } from '../../scripts/data_importers/parse_nethack.ts';
import { prefixId } from '../../scripts/data_importers/utils.ts';
import type { Verb } from '../../src/constants/verbs.constants.ts';
import { addComponent, createEntity, getComponent, getPlayerEntityId } from '../../src/core/ecs/ecs_core.ts';
import { setGameState } from '../../src/core/game-loop.ts';
import {
  buildTelemetryExportPayload,
  computeRenderRollingStats,
  computeTurnRollingStats,
  MAX_AI_HISTORY_SAMPLES,
  MAX_RENDER_HISTORY_SAMPLES,
  MAX_TURN_HISTORY_SAMPLES,
  perfTracker,
  recordAISample,
  recordDomainMarkedDirty,
  recordHoverTileChange,
  recordRenderSample,
  recordSchedulerSliceYield,
  recordTurnSample,
  resetPerfTracker,
  SLOW_RENDER_THRESHOLD_MS,
  SLOW_TURN_THRESHOLD_MS
} from '../../src/core/performance.ts';
import { rng } from '../../src/core/rng.ts';
import {
  flushTelemetryQueue,
  getTelemetryStore,
  pushTelemetryEvents,
  setTelemetryStore
} from '../../src/core/telemetry.ts';
import { createBlankSlateCampaign } from '../../src/editor/blank_slate_campaign.ts';
import { validateCampaign } from '../../src/editor/campaign_validator.ts';
import { validateTriggers } from '../../src/editor/validator/trigger.validator.ts';
import { generateArea } from '../../src/map/generator.ts';
import { generateAreaAsync } from '../../src/map/generator_async.ts';
import { applyPacingCosts, evaluatePacing } from '../../src/systems/pacing.system.ts';
import {
  evaluateTargetMatcher,
  getEntityMatcherData,
  getValidReactionsForTarget,
  matchesEntityTagCondition,
  processReactions
} from '../../src/systems/reaction.system.ts';
import { processSchemeTurn } from '../../src/systems/scheme.system.ts';
import { compilePhases, compileScheme } from '../../src/systems/scheme_compiler.ts';
import { evaluateMinionMoraleAndAwareness, recruitMinion } from '../../src/systems/scheme/scheme_recruitment.ts';
import { processGlobalTriggers, processTraps } from '../../src/systems/trigger.system.ts';
import {
  compileTrigger,
  injectTrigger,
  removeTrigger,
  TriggerPlaceholderValidationError
} from '../../src/systems/trigger-composer.system.ts';
import { SchemePhaseMutationSchema } from '../../src/types/campaign/social.ts';
import {
  ComponentType,
  type FighterComponent,
  type MemoryComponent,
  type QuestLogComponent,
  type SchemeComponent,
  type TrapComponent
} from '../../src/types/components.types.ts';
import { GameEventType } from '../../src/types/events.types.ts';
import { UIMode } from '../../src/types/game-state.types.ts';
import type { TriggerDefinition } from '../../src/types/trigger.types.ts';
import { buildGameState as createInitialState, loadCampaignFromDisk as loadCampaignFixture } from '../_helpers/fixtures.ts';

describe('M219 Track E3 — Triggers, Schemes, Reactions & Worldgen Live Verification (10 Gaps)', () => {
  test('1. console:global-trigger-engine-loop-tests — MAX_TRIGGER_LOOPS runaway guard, pacing fallback consequences, and unknown condition validator report', async () => {
    const campaign = createBlankSlateCampaign('classic');
    let state = createInitialState(campaign);

    const selfRetriggerA: TriggerDefinition = {
      id: 'loop_trigger_a',
      eventType: GameEventType.WorldEventFired,
      conditions: [],
      consequences: [
        {
          type: 'emit_event',
          eventType: GameEventType.WorldEventFired,
          payload: { worldEventId: 'loop_ping' }
        }
      ]
    };

    state = injectTrigger(state, selfRetriggerA);
    state = {
      ...state,
      events: [{ type: GameEventType.WorldEventFired, worldEventId: 'loop_ping' }]
    };

    expect(() => processGlobalTriggers(state, 0)).toThrow(/TriggerRunawayError/);

    // Pacing-blocked trigger falls through to fallbackConsequences
    let fallbackState = createInitialState(createBlankSlateCampaign('classic'));
    const pacedTrigger: TriggerDefinition = {
      id: 'paced_with_fallback',
      eventType: GameEventType.WorldEventFired,
      conditions: [],
      pacing: {
        dramaCost: 100,
        requiresSafeContext: false
      },
      consequences: [
        {
          type: 'set_fact',
          target: 'primary_fired'
        }
      ],
      fallbackConsequences: [
        {
          type: 'set_fact',
          target: 'fallback_fired'
        }
      ]
    };
    fallbackState = injectTrigger(fallbackState, pacedTrigger);
    fallbackState = {
      ...fallbackState,
      dramaTracker: {
        ...fallbackState.dramaTracker,
        globalBudget: 10
      },
      events: [{ type: GameEventType.WorldEventFired, worldEventId: 'paced_check' }]
    };

    const pacedRes = processGlobalTriggers(fallbackState, 0);
    const playerId = getPlayerEntityId(pacedRes.state)!;
    const playerMem = getComponent(pacedRes.state, playerId, ComponentType.Memory) as MemoryComponent | undefined;
    expect(playerMem?.facts).toContain('fallback_fired');
    expect(playerMem?.facts).not.toContain('primary_fired');

    // Unknown condition predicate reported by validator
    const badCampaign = {
      ...campaign,
      triggers: {
        bad_trigger: {
          id: 'bad_trigger',
          eventType: GameEventType.WorldEventFired,
          conditions: [{ type: 'nonexistent_predicate_xyz' } as unknown as TriggerDefinition['conditions'][number]],
          consequences: []
        }
      }
    };
    const triggerErrors = await validateTriggers(badCampaign);
    expect(triggerErrors.some((e) => e.message.includes('nonexistent_predicate_xyz'))).toBe(true);
  });

  test('2. console:trigger-graph-live-verification — Mixed player/quest/social/systemic-entity triggers, pacing & foreshadowing, and order-independence', () => {
    const campaign = createBlankSlateCampaign('classic');

    const playerTrigger: TriggerDefinition = {
      id: 'trg_player',
      eventType: GameEventType.WorldEventFired,
      conditions: [{ type: 'has_fact', target: 'seed_fact' }],
      pacing: {
        dramaCost: 15,
        cooldownId: 'cd_player',
        cooldownTurns: 5,
        requiresSafeContext: false
      },
      foreshadowing: {
        requiredKnowledgeTags: ['omen_tag']
      },
      consequences: [{ type: 'set_fact', target: 'fact_player_area' }]
    };

    const questTrigger: TriggerDefinition = {
      id: 'trg_quest',
      eventType: GameEventType.WorldEventFired,
      conditions: [{ type: 'has_fact', target: 'seed_fact' }],
      consequences: [{ type: 'grant_quest', questId: 'main_quest' }]
    };

    const socialTrigger: TriggerDefinition = {
      id: 'trg_social',
      eventType: GameEventType.WorldEventFired,
      conditions: [{ type: 'faction_standing', target: 'monster', operator: '>=', value: -10 }],
      consequences: [{ type: 'modify_standing', factionId: 'monster', amount: 5 }]
    };

    const systemicTrigger: TriggerDefinition = {
      id: 'trg_systemic',
      eventType: GameEventType.WorldEventFired,
      conditions: [{ type: 'has_fact', target: 'seed_fact' }],
      consequences: [{ type: 'heal', targetId: 'player', amount: 4 }]
    };

    const buildSessionWithTriggerOrder = (orderedTriggers: ReadonlyArray<TriggerDefinition>) => {
      let st = createInitialState(campaign);
      const pId = getPlayerEntityId(st)!;
      const fighter = getComponent(st, pId, ComponentType.Fighter) as FighterComponent;
      st = addComponent(st, pId, { ...fighter, hp: Math.max(1, fighter.maxHp - 5) });
      const mem = getComponent(st, pId, ComponentType.Memory) as MemoryComponent;
      st = addComponent(st, pId, {
        ...mem,
        facts: ['seed_fact'],
        knowledge: {
          clue_1: {
            id: 'clue_1',
            type: 'rumor',
            description: 'A dark omen',
            tags: ['omen_tag']
          }
        }
      });
      st = {
        ...st,
        uiMode: UIMode.Game,
        globalTurn: 10,
        dramaTracker: {
          globalBudget: 50,
          domainBudgets: {},
          activeCooldowns: {},
          lastMajorEventTurn: 0
        },
        campaign: {
          ...st.campaign,
          quests: {
            ...st.campaign.quests,
            main_quest: {
              id: 'main_quest',
              title: 'Main Quest',
              description: 'Test quest',
              objectives: [{ id: 'obj_1', description: 'Step 1', type: 'reach_area', targetId: 'start_area', requiredCount: 1 }]
            }
          }
        }
      };
      for (const trg of orderedTriggers) {
        st = injectTrigger(st, trg);
      }
      st = {
        ...st,
        events: [{ type: GameEventType.WorldEventFired, worldEventId: 'mixed_check', entityId: pId } as unknown as typeof st.events[0]]
      };
      return processGlobalTriggers(st, 0).state;
    };

    const forwardState = buildSessionWithTriggerOrder([playerTrigger, questTrigger, socialTrigger, systemicTrigger]);
    const reverseState = buildSessionWithTriggerOrder([systemicTrigger, socialTrigger, questTrigger, playerTrigger]);

    const fwdPlayerId = getPlayerEntityId(forwardState)!;
    const revPlayerId = getPlayerEntityId(reverseState)!;

    const fwdMem = getComponent(forwardState, fwdPlayerId, ComponentType.Memory) as MemoryComponent;
    const revMem = getComponent(reverseState, revPlayerId, ComponentType.Memory) as MemoryComponent;
    expect(fwdMem.facts).toContain('fact_player_area');
    expect(fwdMem.facts).toEqual(revMem.facts);
    expect(fwdMem.factionStandings['monster']).toBe(5);
    expect(revMem.factionStandings['monster']).toBe(5);

    const fwdQuest = getComponent(forwardState, fwdPlayerId, ComponentType.QuestLog) as QuestLogComponent;
    expect(fwdQuest.quests['main_quest']?.status).toBe('active');

    const fwdFighter = getComponent(forwardState, fwdPlayerId, ComponentType.Fighter) as FighterComponent;
    const revFighter = getComponent(reverseState, revPlayerId, ComponentType.Fighter) as FighterComponent;
    expect(fwdFighter.hp).toBe(revFighter.hp);

    // Pacing budget and cooldown updated identically
    expect(forwardState.dramaTracker.globalBudget).toBe(35);
    expect(forwardState.dramaTracker.activeCooldowns['cd_player']).toBe(15);
    expect(evaluatePacing(forwardState, playerTrigger)).toEqual({
      allowed: false,
      reason: 'cooldown_active'
    });

    const manualCostState = applyPacingCosts(forwardState, {
      ...playerTrigger,
      pacing: { dramaCost: 5, cooldownId: 'cd_manual', cooldownTurns: 3, requiresSafeContext: false }
    });
    expect(manualCostState.dramaTracker.globalBudget).toBe(30);
    expect(manualCostState.dramaTracker.activeCooldowns['cd_manual']).toBe(13);
  });

  test('3. console:trigger-template-validation-tests — compileTrigger known & unknown placeholders, injectTrigger/removeTrigger, and validateTriggers template schema validation', async () => {
    const campaign = createBlankSlateCampaign('classic');
    let state = createInitialState({
      ...campaign,
      triggerTemplates: {
        nemesis_taunt: {
          id: 'nemesis_taunt',
          eventType: GameEventType.WorldEventFired,
          conditions: [{ type: 'has_fact', target: '$REQUIRED_FACT' }],
          consequences: [{ type: 'force_say', message: 'Nemesis $NEMESIS_NAME taunts you!' }]
        }
      }
    });

    const compiled = compileTrigger(
      'nemesis_taunt',
      {
        $REQUIRED_FACT: 'boss_awakened',
        $NEMESIS_NAME: 'Gorgoroth'
      },
      state,
      'compiled_nemesis_taunt_1'
    );
    expect(compiled.id).toBe('compiled_nemesis_taunt_1');
    expect(compiled.conditions[0]).toEqual({ type: 'has_fact', target: 'boss_awakened' });
    expect(compiled.consequences[0]).toEqual({
      type: 'force_say',
      message: 'Nemesis Gorgoroth taunts you!'
    });

    // Unbound placeholder throws TriggerPlaceholderValidationError naming the placeholder
    expect(() =>
      compileTrigger(
        'nemesis_taunt',
        {
          $REQUIRED_FACT: 'boss_awakened'
        },
        state,
        'compiled_missing_placeholder'
      )
    ).toThrow(TriggerPlaceholderValidationError);

    try {
      compileTrigger('nemesis_taunt', { $REQUIRED_FACT: 'boss_awakened' }, state, 'compiled_missing');
    } catch (err) {
      expect(err).toBeInstanceOf(TriggerPlaceholderValidationError);
      expect((err as TriggerPlaceholderValidationError).placeholder).toBe('$NEMESIS_NAME');
    }

    // Inject & remove trigger agreement with campaign registry & validator
    state = injectTrigger(state, compiled);
    expect(state.campaign.triggers['compiled_nemesis_taunt_1']).toBeDefined();
    expect(
      state.campaign.triggerBuckets?.[GameEventType.WorldEventFired]?.some((t) => t.id === 'compiled_nemesis_taunt_1')
    ).toBe(true);
    expect(await validateTriggers(state.campaign)).toHaveLength(0);

    state = removeTrigger(state, 'compiled_nemesis_taunt_1');
    expect(state.campaign.triggers['compiled_nemesis_taunt_1']).toBeUndefined();
    expect(
      state.campaign.triggerBuckets?.[GameEventType.WorldEventFired]?.some(
        (t) => t.id === 'compiled_nemesis_taunt_1'
      ) ?? false
    ).toBe(false);

    // Invalid template rejected by validateTriggers
    const invalidTemplateCampaign = {
      ...state.campaign,
      triggerTemplates: {
        malformed_template: {
          id: 'malformed_template'
          // missing eventType, conditions, consequences
        } as unknown as TriggerDefinition
      }
    };
    const templateErrors = await validateTriggers(invalidTemplateCampaign);
    expect(templateErrors.some((e) => e.path === '/triggerTemplates/malformed_template')).toBe(true);
  });

  test('4. console:trap-state-schema-and-runaway-tests — Declarative TrapComponent arm/disarm/cooldown, self-retriggering trap runaway guard, and unknown consequence validator error', async () => {
    const campaign = createBlankSlateCampaign('classic');
    let state = createInitialState(campaign);
    const playerId = getPlayerEntityId(state)!;
    const playerPos = getComponent(state, playerId, ComponentType.Position)!;

    let trapId;
    [state, trapId] = createEntity(state);
    state = addComponent(state, trapId, {
      type: ComponentType.Position,
      x: playerPos.x,
      y: playerPos.y
    });
    state = addComponent(state, trapId, {
      type: ComponentType.Trap,
      triggerId: 'spike_trap_trg',
      triggered: false,
      armed: true,
      canReset: true,
      cooldownTurns: 3,
      triggerCount: 0,
      maxActivationsPerTurn: 2
    });

    state = { ...state, globalTurn: 10, events: [] };

    // First step triggers trap, disarms it, and sets cooldownUntilTurn = 13
    state = processTraps(state, playerId);
    let trapComp = getComponent(state, trapId, ComponentType.Trap) as TrapComponent;
    expect(trapComp.triggered).toBe(true);
    expect(trapComp.armed).toBe(false);
    expect(trapComp.triggerCount).toBe(1);
    expect(trapComp.cooldownUntilTurn).toBe(13);
    expect(state.events.filter((e) => e.type === GameEventType.TrapTriggered)).toHaveLength(1);

    // Stepping again before cooldown elapses does not retrigger
    state = processTraps(state, playerId);
    expect(state.events.filter((e) => e.type === GameEventType.TrapTriggered)).toHaveLength(1);

    // Once globalTurn reaches 13, canReset trap fires again
    state = { ...state, globalTurn: 13 };
    state = processTraps(state, playerId);
    trapComp = getComponent(state, trapId, ComponentType.Trap) as TrapComponent;
    expect(trapComp.triggerCount).toBe(2);
    expect(state.events.filter((e) => e.type === GameEventType.TrapTriggered)).toHaveLength(2);

    // Self-retriggering trap forced armed in a tight loop on the same turn stops at maxActivationsPerTurn (2)
    for (let i = 0; i < 10; i++) {
      const currentTrap = getComponent(state, trapId, ComponentType.Trap) as TrapComponent;
      state = addComponent(state, trapId, {
        ...currentTrap,
        armed: true,
        triggered: false,
        cooldownUntilTurn: undefined
      });
      state = processTraps(state, playerId);
    }
    const finalTrap = getComponent(state, trapId, ComponentType.Trap) as TrapComponent;
    expect(finalTrap.turnTriggerCount).toBe(2);

    // Unknown consequence type reported by validateTriggers
    const badConsequenceCampaign = {
      ...campaign,
      triggers: {
        bad_cons_trg: {
          id: 'bad_cons_trg',
          eventType: GameEventType.TrapTriggered,
          conditions: [],
          consequences: [{ type: 'unknown_consequence_action_xyz' } as unknown as TriggerDefinition['consequences'][0]]
        }
      }
    };
    const errors = await validateTriggers(badConsequenceCampaign);
    expect(errors.some((e) => e.message.includes('unknown_consequence_action_xyz'))).toBe(true);
  });

  test('5. console:reaction-orchestration-live-verification — matchesEntityTagCondition, evaluateTargetMatcher, getEntityMatcherData, getValidReactionsForTarget, and processReactions', () => {
    // Conjunction, disjunction, and negation on matchesEntityTagCondition
    const complexTagCond = {
      selfTagsAll: ['alchemist'],
      targetTagsNone: ['immune_fire'],
      anyOf: [{ effectTagsAll: ['fire'] }, { effectTagsAny: ['acid', 'lightning'] }]
    };
    expect(matchesEntityTagCondition(complexTagCond, ['wooden'], ['fire'], ['alchemist'])).toBe(true);
    expect(matchesEntityTagCondition(complexTagCond, ['wooden', 'immune_fire'], ['fire'], ['alchemist'])).toBe(false);
    expect(matchesEntityTagCondition(complexTagCond, ['wooden'], ['cold'], ['alchemist'])).toBe(false);

    const igniteVerb: Verb = 'ignite';
    const campaign = createBlankSlateCampaign('classic');
    let state = createInitialState({
      ...campaign,
      reactions: [
        {
          id: 'rx_ignite_barrel',
          verb: igniteVerb,
          priority: 10,
          sourceMatcher: {
            targetType: 'entity',
            tags: ['igniter'],
            traits: ['spark']
          },
          targetMatcher: {
            targetType: 'entity',
            tags: ['flammable']
          },
          contextMatcher: {
            factionStanding: {
              factionId: 'player',
              min: -10,
              max: 100
            }
          },
          message: 'The flammable barrel catches fire!',
          consequences: [
            {
              type: 'set_fact',
              target: 'barrel_ignited'
            }
          ]
        }
      ]
    });

    const playerId = getPlayerEntityId(state)!;
    state = addComponent(state, playerId, {
      type: ComponentType.Tags,
      tags: ['player', 'igniter']
    });
    state = addComponent(state, playerId, {
      type: ComponentType.Traits,
      traits: ['spark']
    });

    let barrelId;
    [state, barrelId] = createEntity(state);
    state = addComponent(state, barrelId, {
      type: ComponentType.Tags,
      tags: ['flammable']
    });
    state = addComponent(state, barrelId, {
      type: ComponentType.Memory,
      grudges: [],
      factionStandings: {},
      facts: [],
      knowledge: {}
    });

    const barrelMatcherData = getEntityMatcherData(state, barrelId);
    expect(barrelMatcherData.tags).toContain('flammable');
    expect(
      evaluateTargetMatcher(state, state.campaign.reactions[0]!.targetMatcher, {
        type: 'entity',
        entityId: barrelId
      })
    ).toBe(true);

    const matchesFirst = getValidReactionsForTarget(state, igniteVerb, playerId, {
      type: 'entity',
      entityId: barrelId
    });
    expect(matchesFirst.map((r) => r.id)).toEqual(['rx_ignite_barrel']);

    const rxRes1 = processReactions(state, igniteVerb, playerId, {
      type: 'entity',
      entityId: barrelId
    });
    expect(rxRes1.success).toBe(true);
    const memAfter1 = getComponent(rxRes1.state, barrelId, ComponentType.Memory) as MemoryComponent;
    expect(memAfter1.facts.filter((f) => f === 'barrel_ignited')).toHaveLength(1);

    // Repeated pass over same state yields stable matched set and does not duplicate idempotent fact
    const matchesSecond = getValidReactionsForTarget(rxRes1.state, igniteVerb, playerId, {
      type: 'entity',
      entityId: barrelId
    });
    expect(matchesSecond.map((r) => r.id)).toEqual(['rx_ignite_barrel']);
    const rxRes2 = processReactions(rxRes1.state, igniteVerb, playerId, {
      type: 'entity',
      entityId: barrelId
    });
    const memAfter2 = getComponent(rxRes2.state, barrelId, ComponentType.Memory) as MemoryComponent;
    expect(memAfter2.facts.filter((f) => f === 'barrel_ignited')).toHaveLength(1);
  });

  test('6. console:scheme-phase-live-verification — compileScheme, compilePhases, SchemePhaseMutationSchema, processSchemeTurn, recruitMinion, and evaluateMinionMoraleAndAwareness', () => {
    rng.setSeed(21906);
    const baseCampaign = loadCampaignFixture('default');
    let state = createInitialState(baseCampaign);

    const parsedMutation = SchemePhaseMutationSchema.parse({
      targetAreaId: state.currentAreaId,
      addedTags: ['scheme_corrupted'],
      budgetModifier: 25
    });
    expect(parsedMutation.targetAreaId).toBe(state.currentAreaId);

    // Configure deterministic 1-phase scheme recipe and phase block
    state = {
      ...state,
      campaign: {
        ...state.campaign,
        villains: {
          ...state.campaign.villains,
          cult_master: {
            id: 'cult_master',
            name: 'Cult Master',
            recruitmentPreferences: {
              targetTags: ['enemy'],
              leverageWeight: {
                money: 20,
                ideology: 50,
                coercion: 10,
                ego: 10
              }
            }
          }
        },
        phaseBlocks: {
          phase_infiltrate: {
            id: 'phase_infiltrate',
            name: 'Infiltrate Start Area',
            narrativeVerb: 'corrupt the well',
            requiredAgreements: 1,
            evidenceTags: ['cult_sign'],
            mutations: [parsedMutation]
          }
        },
        schemeRecipes: {
          cult_plot: {
            id: 'cult_plot',
            name: 'Cult Plot',
            villainArchetypeId: 'cult_master',
            phaseLength: 1,
            phaseTags: ['cult_sign']
          }
        }
      }
    };

    const compiledPhases = compilePhases(state.campaign, 'cult_plot');
    expect(compiledPhases).toHaveLength(1);
    expect(compiledPhases[0]?.id).toBe('phase_infiltrate');

    let mastermindId;
    [state, mastermindId] = createEntity(state);
    state = compileScheme(state, 'cult_plot', mastermindId);

    let schemeComp = getComponent(state, mastermindId, ComponentType.Scheme) as SchemeComponent;
    expect(schemeComp.currentPhase).toBe(0);
    expect(schemeComp.activeMinions).toHaveLength(0);

    // Turn 1: requiredAgreements is 1 and activeMinions is 0 -> recruits a minion via recruitMinion
    state = processSchemeTurn(state, mastermindId);
    schemeComp = getComponent(state, mastermindId, ComponentType.Scheme) as SchemeComponent;
    expect(schemeComp.activeMinions).toHaveLength(1);
    expect(schemeComp.currentPhase).toBe(0);

    // Verify evaluateMinionMoraleAndAwareness when a minion is missing vs present
    const fakeMissingScheme: SchemeComponent = {
      ...schemeComp,
      activeMinions: [...schemeComp.activeMinions, 999999 as typeof mastermindId],
      conspiracyAwareness: 80
    };
    const moraleOutcome = evaluateMinionMoraleAndAwareness(state, mastermindId, fakeMissingScheme);
    expect(moraleOutcome.state.events.some((e) => e.type === GameEventType.SchemeEscalated)).toBe(true);

    // Direct recruitMinion call also registers agreement & moves minion to limbo
    const directRecruitState = recruitMinion(
      state,
      mastermindId,
      schemeComp,
      state.campaign.villains['cult_master']!
    );
    const afterDirectRecruit = getComponent(directRecruitState, mastermindId, ComponentType.Scheme) as SchemeComponent;
    expect(afterDirectRecruit.activeMinions.length).toBe(2);

    // Turn 2: requiredAgreements (1) met -> phase mutates area and advances currentPhase from 0 to 1
    state = processSchemeTurn(state, mastermindId);
    schemeComp = getComponent(state, mastermindId, ComponentType.Scheme) as SchemeComponent;
    expect(schemeComp.currentPhase).toBe(1);
    expect(state.events.some((e) => e.type === GameEventType.SchemeMutatedArea)).toBe(true);
    expect(state.events.some((e) => e.type === GameEventType.SchemeAdvanced)).toBe(true);
  });

  test('7. console:generation-stage-determinism-tests — DLA and Voronoi seed sweeps and sync vs. async generation convergence without contaminating ROT.RNG', () => {
    const baseCampaign = createBlankSlateCampaign('classic');
    const campaign = {
      ...baseCampaign,
      rules: {
        ...baseCampaign.rules,
        map: {
          ...baseCampaign.rules.map,
          width: 28,
          height: 20
        }
      },
      areas: {
        ...baseCampaign.areas,
        dla_caverns: {
          id: 'dla_caverns',
          name: 'DLA Caverns',
          generatorType: 'dla' as const,
          dangerRating: 1,
          connections: []
        },
        voronoi_wilds: {
          id: 'voronoi_wilds',
          name: 'Voronoi Wilds',
          generatorType: 'voronoi' as const,
          dangerRating: 1,
          connections: []
        }
      }
    };

    const runAsyncToCompletion = (areaId: string, seed: number) => {
      rng.setSeed(seed);
      const gen = generateAreaAsync(campaign, areaId);
      let step = gen.next();
      while (!step.done) {
        // Perturb ROT.RNG between yield slices to prove generator_async snapshots & restores ROT.RNG state!
        ROT.RNG.getUniform();
        step = gen.next();
      }
      return step.value;
    };

    for (const areaId of ['dla_caverns', 'voronoi_wilds']) {
      rng.setSeed(10101);
      const syncSeedA1 = generateArea(campaign, areaId);

      rng.setSeed(10101);
      const syncSeedA2 = generateArea(campaign, areaId);

      rng.setSeed(20202);
      const syncSeedB = generateArea(campaign, areaId);

      const asyncSeedA = runAsyncToCompletion(areaId, 10101);

      expect(JSON.stringify(syncSeedA1.map.tiles)).toBe(JSON.stringify(syncSeedA2.map.tiles));
      expect(JSON.stringify(syncSeedA1.map.tiles)).toBe(JSON.stringify(asyncSeedA.map.tiles));
      expect(syncSeedA1.startPos).toEqual(asyncSeedA.startPos);
      expect(JSON.stringify(syncSeedA1.map.tiles)).not.toBe(JSON.stringify(syncSeedB.map.tiles));
    }
  });

  test('8. console:dataset-import-pipeline-test-coverage — NetHack & Incursion fixture parsing determinism and compiled megacampaign schema integrity', async () => {
    const nethackMonsterFixture = `
      MON(NAM("grid bug"), S_XAN, LVL(0, 12, 9, 0, 0), (G_GENO | 1),
          A(ATTK(AT_BITE, AD_ELEC, 1, 1), NO_ATTK, NO_ATTK, NO_ATTK, NO_ATTK, NO_ATTK),
          SIZ(15, 10, 0, MS_SILENT, MZ_TINY), 0, 0,
          M1_ANIMAL, M2_HOSTILE, M3_INFRAVISIBLE, 1, CLR_MAGENTA)
    `;
    const nethackItemFixture = `
      WEAPON("long sword", "broadblade", 1, 0, 0, 0, 40, 15, 8, 12, PIERCE, P_BROAD_SWORD, 1, IRON, HI_METAL)
      POTION("healing", "ruby", 1, P_HEALING, 0, 50, CLR_RED)
      SCROLL("identify", "ZELGO MER", 1, 0, 20, CLR_WHITE)
    `;

    const parsedNhMonsters1 = parseNethackMonstersText(nethackMonsterFixture);
    const parsedNhMonsters2 = parseNethackMonstersText(nethackMonsterFixture);
    expect(parsedNhMonsters1).toEqual(parsedNhMonsters2);
    expect(parsedNhMonsters1[0]?.rawId).toBe('grid_bug');
    expect(prefixId('nethack', parsedNhMonsters1[0]!.rawId)).toBe('nethack_grid_bug');

    const parsedNhItems = parseNethackItemsText(nethackItemFixture);
    expect(parsedNhItems.map((i) => i.rawId)).toEqual(['long_sword', 'potion_of_healing', 'scroll_of_identify']);

    const incursionMonsterFixture = `
      Monster "cave goblin" : MA_GOBLIN {
        Image: green 'g'; CR: 2; HD: 12; Arm: 14; Spd: 110%;
        Flags: M_HUMANOID, M_HOSTILE;
        Immune: DF_POISON;
      }
    `;
    const incursionItemFixture = `
      Item "dwarven waraxe" : T_WEAPON {
        Mat: MAT_IRON; Weight: 65; SDmg: 1d10;
        Flags: WT_SLASHING;
      }
    `;
    const incursionMapFixture = `
      Region "goblin_outpost" {
        Tiles:
          '#': $"stone wall",
          '.': $"stone floor";
        Grid: {:
          #####
          #...#
          #####
        :}
      }
    `;

    const incMonsters = parseIncursionMonstersText(incursionMonsterFixture);
    expect(incMonsters).toHaveLength(1);
    expect(incMonsters[0]?.rawId).toBe('cave_goblin');
    expect(prefixId('incursion', incMonsters[0]!.rawId)).toBe('incursion_cave_goblin');

    const incItems = parseIncursionItemsText(incursionItemFixture);
    expect(incItems).toHaveLength(1);
    expect(incItems[0]?.rawId).toBe('dwarven_waraxe');

    const incMaps = parseIncursionMapsText(incursionMapFixture);
    expect(incMaps).toHaveLength(1);
    expect(incMaps[0]?.rawId).toBe('goblin_outpost');
    expect(incMaps[0]?.layout).toEqual(['#####', '#...#', '#####']);

    // Verify the compiled megacampaign passes campaign validation with zero errors
    const megaCampaign = loadCampaignFixture('megacampaign');
    const megaReport = await validateCampaign(megaCampaign);
    expect(megaReport.errors.filter((e) => e.severity === 'error')).toHaveLength(0);
  });

  test('9. console:file-length-hygiene-check-test-coverage — runFileLengthCheck threshold classification, .ts-only discovery, and advisory exit', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'm219-file-len-'));
    try {
      const shortTsPath = path.join(tmpDir, 'short_module.ts');
      const longTsPath = path.join(tmpDir, 'long_module.ts');
      const ignoredJsonPath = path.join(tmpDir, 'ignored_data.json');
      const ignoredDtsPath = path.join(tmpDir, 'ignored_types.d.ts');

      fs.writeFileSync(shortTsPath, Array.from({ length: 50 }, (_, i) => `export const x${i} = ${i};`).join('\n'));
      fs.writeFileSync(longTsPath, Array.from({ length: 325 }, (_, i) => `export const y${i} = ${i};`).join('\n'));
      fs.writeFileSync(ignoredJsonPath, Array.from({ length: 500 }, () => '{"a":1}').join('\n'));
      fs.writeFileSync(ignoredDtsPath, Array.from({ length: 500 }, (_, i) => `export type T${i} = number;`).join('\n'));

      const result = runFileLengthCheck(tmpDir, 300);
      expect(result.scannedFiles.map((f) => path.basename(f.filePath)).sort()).toEqual([
        'long_module.ts',
        'short_module.ts'
      ]);
      expect(result.warnings).toHaveLength(1);
      expect(path.basename(result.warnings[0]!.filePath)).toBe('long_module.ts');
      expect(result.warnings[0]!.lines).toBe(325);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('10. console:performance-and-telemetry-harness-tests — perfTracker history caps, slow thresholds, rolling stats, scheduler/domain/hover counters, and telemetry queue flush', () => {
    resetPerfTracker();

    // Record MAX_TURN_HISTORY_SAMPLES + 5 turn samples
    for (let i = 0; i < MAX_TURN_HISTORY_SAMPLES + 5; i++) {
      const isSlow = i % 10 === 0;
      recordTurnSample({
        intentType: 'Move',
        actorEntityId: 1,
        isPlayer: true,
        dispatchActionMs: 2,
        stabilizationMs: 1,
        fieldsAndInvestigationMs: 1,
        cadenceAndLedgerMs: 1,
        fovAndExploreMs: 1,
        autoPauseMs: 0,
        totalTurnMs: isSlow ? SLOW_TURN_THRESHOLD_MS + 4 : 6
      });
    }
    expect(perfTracker.turnHistory).toHaveLength(MAX_TURN_HISTORY_SAMPLES);
    expect(perfTracker.turnCount).toBe(MAX_TURN_HISTORY_SAMPLES + 5);
    expect(perfTracker.slowTurnCount).toBeGreaterThan(0);

    const turnStats = computeTurnRollingStats();
    expect(turnStats.sampleCount).toBe(MAX_TURN_HISTORY_SAMPLES);
    expect(turnStats.maxTotalMs).toBe(SLOW_TURN_THRESHOLD_MS + 4);
    expect(turnStats.avgDispatchMs).toBe(2);

    // Record MAX_RENDER_HISTORY_SAMPLES + 3 render samples
    for (let i = 0; i < MAX_RENDER_HISTORY_SAMPLES + 3; i++) {
      recordRenderSample({
        dirtyDomains: ['hud'],
        snapshotBuildMs: 1,
        canvasDrawMs: 4,
        overlaysMs: 1,
        hudDomainMs: 1,
        logDomainMs: 1,
        inventoryDomainMs: 1,
        modalsDomainMs: 1,
        debugDomainMs: 0,
        totalRenderMs: i === 0 ? SLOW_RENDER_THRESHOLD_MS + 2 : 10,
        drawCalls: 42,
        fullRedraw: false
      });
    }
    expect(perfTracker.renderHistory).toHaveLength(MAX_RENDER_HISTORY_SAMPLES);
    expect(perfTracker.slowRenderFrameCount).toBe(1);

    const renderStats = computeRenderRollingStats();
    expect(renderStats.sampleCount).toBe(MAX_RENDER_HISTORY_SAMPLES);
    expect(renderStats.avgCanvasDrawMs).toBe(4);

    // Record AI samples, scheduler slice yields, dirty domains, and hover tile changes
    for (let i = 0; i < MAX_AI_HISTORY_SAMPLES + 2; i++) {
      recordAISample({ entityId: 2, durationMs: 3, intentType: 'Wait' });
    }
    expect(perfTracker.aiHistory).toHaveLength(MAX_AI_HISTORY_SAMPLES);

    recordSchedulerSliceYield();
    recordSchedulerSliceYield();
    recordDomainMarkedDirty('hud');
    recordDomainMarkedDirty('hud');
    recordHoverTileChange();

    expect(perfTracker.schedulerSliceYields).toBe(2);
    expect(perfTracker.domainDirtyMarkCounts['hud']).toBe(2);
    expect(perfTracker.hoverTileChanges).toBe(1);

    // Initialize live game state & telemetry store and verify pushTelemetryEvents + flushTelemetryQueue
    const campaign = createBlankSlateCampaign('classic');
    const state = createInitialState(campaign);
    setGameState(state);
    const playerId = getPlayerEntityId(state)!;

    setTelemetryStore({
      playerDeaths: 0,
      damageTaken: 0,
      resourcesConsumed: 0,
      questsCompleted: 0
    });

    pushTelemetryEvents([
      { type: GameEventType.EntityDamaged, entityId: playerId, amount: 12 },
      { type: GameEventType.ItemUsed, entityId: playerId, itemId: 'healing_potion' },
      { type: GameEventType.QuestCompleted, questId: 'q1' },
      { type: GameEventType.EntityDied, victimId: playerId }
    ]);
    flushTelemetryQueue();

    const store = getTelemetryStore();
    expect(store).toEqual({
      playerDeaths: 1,
      damageTaken: 12,
      resourcesConsumed: 1,
      questsCompleted: 1
    });

    const payload = buildTelemetryExportPayload(state, { fps: 60 });
    expect(payload['gameplayTelemetry']).toEqual(store);
    expect((payload['performanceSummary'] as Record<string, unknown>)['schedulerSliceYields']).toBe(2);
  });
});
