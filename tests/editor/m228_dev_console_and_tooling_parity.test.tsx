import { afterEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { render } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { z } from 'zod';
import {
  auditCampaignRegistryParity,
  auditDebugConsoleParity,
  auditZRefParity,
  auditZodFormCoverage,
  runDevToolsAudit
} from '../../scripts/audit-dev-tools.ts';
import { dispatchAction } from '../../src/actions/action.registry.ts';
import {
  createDebugAdjustFactionStandingAction,
  createDebugAdjustPietyAction,
  createDebugAdvanceClockAction,
  createDebugClearBountiesAction,
  createDebugDespawnEntityAction,
  createDebugFastForwardSchemesAction,
  createDebugGodModeAction,
  createDebugGrantCurrencyAction,
  createDebugGrantXpAction,
  createDebugHealAndRestoreAction,
  createDebugMacroWorldAction,
  createDebugManageStatusAction,
  createDebugPromoteAction,
  createDebugResetNeedsMoodAction,
  createDebugRevealMapAction,
  createDebugSpawnEntityAction,
  createDebugSpawnItemAction,
  createDebugTeleportAction
} from '../../src/actions/debug.actions.ts';
import { DEBUG_COMMAND_REGISTRY } from '../../src/core/debug_command_registry.ts';
import { addComponent, getComponent, getPlayerEntityId } from '../../src/core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../src/core/ecs/ecs_display.ts';
import { getGameState, setGameState } from '../../src/core/game-loop.ts';
import { handleGameShortcutKey } from '../../src/core/input/shortcut_input.ts';
import { clearInputQueue } from '../../src/core/input_queue.ts';
import {
  consumeDirtyDomains,
  isDomainDirty,
  markDirtyFromStateDiff,
  PresentationDomain
} from '../../src/core/presentation_queue.ts';
import { resetCommandBindings, resetSettings, setDebugModeEnabled } from '../../src/core/settings.ts';
import { uiStore } from '../../src/rendering/ui/core/ui_store.ts';
import { DebugOverlay } from '../../src/rendering/ui/modals/DebugOverlay.tsx';
import { DebugActorInspectorTab } from '../../src/rendering/ui/modals/debug/DebugActorInspectorTab.tsx';
import { DebugCommandsTab } from '../../src/rendering/ui/modals/debug/DebugCommandsTab.tsx';
import { DebugSocialTab } from '../../src/rendering/ui/modals/debug/DebugSocialTab.tsx';
import { DebugTelemetryTab } from '../../src/rendering/ui/modals/debug/DebugTelemetryTab.tsx';
import {
  applyCharacterCreationToPlayer,
  type CharacterCreationDraft
} from '../../src/rulesets/dnd35e/character_builder.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getEntityCurrencyBalance } from '../../src/systems/currency.system.ts';
import { recordCrimeBounty } from '../../src/systems/crime.system.ts';
import {
  buildLegendsInputFromCampaign,
  generateLegendsWorldSync,
  seedGameStateFromLegends
} from '../../src/systems/macro/legends_simulator.ts';
import { addTimedThought } from '../../src/systems/psychology/thoughts.system.ts';
import { compileScheme } from '../../src/systems/scheme_compiler.ts';
import { resolveCampaignDefaults } from '../../src/utils/campaign_defaults.ts';
import { DAYS_PER_SEASON } from '../../src/constants/macro_world.constants.ts';
import { MAX_NEED_VALUE } from '../../src/constants/personality.constants.ts';
import { MAX_FACTION_STANDING, MIN_FACTION_STANDING } from '../../src/constants/reputation.constants.ts';
import { getTileDefAt } from '../../src/map/map_accessor.ts';
import { getDnD35eDebugActorDiagnostics } from '../../src/rulesets/dnd35e/cartridge/dnd35e_debug_diagnostics.ts';
import { prepareSpellIntoSlot } from '../../src/rulesets/dnd35e/magic/spellbook_actions.ts';
import { getTurnsPerDay, readCalendarContext } from '../../src/systems/world_clock.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type InventoryComponent,
  type MemoryComponent,
  type NeedsComponent,
  type PositionComponent,
  type ReligionComponent,
  type StatusEffectsComponent
} from '../../src/types/components.types.ts';
import { GameEventType } from '../../src/types/events.types.ts';
import { type EntityId, type GameState, UIMode } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildDnD35eClericTestState(seed: number = 6228): { readonly state: GameState; readonly playerId: EntityId } {
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  let state = buildGameState(campaign, seed);
  const playerId = getPlayerEntityId(state)!;
  const draft: CharacterCreationDraft = {
    characterName: 'Brother Kaelen',
    raceId: 'human',
    classId: 'cleric',
    alignment: 'LG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 32,
    baseAbilityScores: { str: 12, dex: 10, con: 14, int: 10, wis: 16, cha: 12 },
    selectedAcfs: [],
    domains: ['sun', 'healing'],
    prohibitedSchools: [],
    selectedFeats: ['toughness'],
    skillRanks: { concentration: 4, diplomacy: 4 },
    knownSpells: [],
    equipmentPackageId: 'cleric_standard',
    deityId: 'pelor'
  };
  state = applyCharacterCreationToPlayer(state, playerId, draft);
  return { state, playerId };
}

function flushUi(): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, 25));
}

let savedStateBeforeTest: GameState | null = null;

afterEach(() => {
  if (savedStateBeforeTest !== null) {
    setGameState(savedStateBeforeTest);
    savedStateBeforeTest = null;
  }
  uiStore.reset();
  clearInputQueue();
  resetSettings();
  resetCommandBindings();
  consumeDirtyDomains();
});

describe('Milestone 228: Self-Discovering Dev Console, Generic ECS Inspector & Parity Gate', () => {
  test('1. Dispatches all 18 IntentType.Debug* intents cleanly across default and dnd35e-crypt campaigns', () => {
    const campaign = loadCampaignFromDisk('default');
    let state = buildGameState(campaign, 6201);
    const playerId = getPlayerEntityId(state)!;
    const defaults = resolveCampaignDefaults(campaign);

    // Seed macro world so DebugMacroWorldAction exercises advance_ticks + weather
    const macroWorld = generateLegendsWorldSync({
      ...buildLegendsInputFromCampaign(campaign, 6201),
      historyYears: 20,
      siteCount: 4
    });
    state = seedGameStateFromLegends(state, macroWorld);

    // RevealMap & GodMode
    state = dispatchAction(state, createDebugRevealMapAction(playerId)).state;
    expect(state.map.isFullyExplored).toBe(true);
    state = dispatchAction(state, createDebugGodModeAction(playerId)).state;
    expect(getComponent(state, playerId, ComponentType.GodMode)).toBeDefined();

    // SpawnEntity using campaign default fallback (no hardcoded 'orc') + explicit template/count
    const countBeforeSpawn = state.entities.length;
    state = dispatchAction(state, createDebugSpawnEntityAction(playerId)).state;
    expect(state.entities.length).toBe(countBeforeSpawn + 1);
    const spawnedFallbackId = state.entities[state.entities.length - 1]!;
    expect(getComponent(state, spawnedFallbackId, ComponentType.Template)?.templateId).toBe(
      defaults.hostileTemplateId
    );

    const anyMonsterId =
      Object.keys(campaign.entities).find((id) => id !== defaults.playerTemplateId) ?? defaults.hostileTemplateId!;
    state = dispatchAction(
      state,
      createDebugSpawnEntityAction(playerId, { templateId: anyMonsterId, count: 2 })
    ).state;
    expect(state.entities.length).toBe(countBeforeSpawn + 3);

    // SpawnItem (into inventory and onto floor)
    const anyItemId = Object.keys(campaign.items)[0]!;
    const invBefore = (getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent).items.length;
    state = dispatchAction(state, createDebugSpawnItemAction(playerId, anyItemId, { count: 2, toInventory: true })).state;
    expect((getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent).items.length).toBe(
      invBefore + 2
    );

    // Teleport within same area & to alternate area
    state = dispatchAction(state, createDebugTeleportAction(playerId, state.currentAreaId, { x: 4, y: 4 })).state;
    const posAfterTp = getComponent(state, playerId, ComponentType.Position) as PositionComponent;
    expect(posAfterTp.x).toBe(4);
    expect(posAfterTp.y).toBe(4);

    const altAreaId = Object.keys(campaign.areas).find((id) => id !== state.currentAreaId);
    if (altAreaId) {
      state = dispatchAction(state, createDebugTeleportAction(playerId, altAreaId, { x: 3, y: 3 })).state;
      expect(state.currentAreaId).toBe(altAreaId);
    }

    // AdvanceClock (hours + next_day)
    const turnBeforeClock = state.globalTurn;
    state = dispatchAction(state, createDebugAdvanceClockAction(playerId, 'hours', { hours: 3 })).state;
    expect(state.globalTurn).toBeGreaterThan(turnBeforeClock);

    // MacroWorldAction (spawn_weather, advance_ticks, clear_weather)
    state = dispatchAction(state, createDebugMacroWorldAction(playerId, 'spawn_weather', { weatherKind: 'storm' })).state;
    expect(state.macroWorld!.weatherFronts.some((f) => f.kind === 'storm')).toBe(true);
    const tickBefore = state.macroWorld!.currentTick;
    state = dispatchAction(state, createDebugMacroWorldAction(playerId, 'advance_ticks', { ticks: 2 })).state;
    expect(state.macroWorld!.currentTick).toBe(tickBefore + 2);
    state = dispatchAction(state, createDebugMacroWorldAction(playerId, 'clear_weather')).state;
    expect(state.macroWorld!.weatherFronts.length).toBe(0);

    // Promote explicit target & FastForwardSchemes
    state = dispatchAction(state, createDebugPromoteAction(playerId, spawnedFallbackId)).state;
    expect(getComponent(state, spawnedFallbackId, ComponentType.Scheme)).toBeUndefined();
    const firstRecipeId = Object.keys(campaign.schemeRecipes)[0]!;
    state = compileScheme(state, firstRecipeId, spawnedFallbackId);
    state = dispatchAction(state, createDebugFastForwardSchemesAction(playerId, 3)).state;
    expect(state.messages.some((m) => m.text.includes('Fast-forwarded schemes 3 turns'))).toBe(true);

    // GrantCurrency, Status apply/clear/clear_all, Needs/Mood reset, FactionStanding, Piety, ClearBounties
    const curBefore = getEntityCurrencyBalance(state, playerId);
    state = dispatchAction(state, createDebugGrantCurrencyAction(playerId, 250)).state;
    expect(getEntityCurrencyBalance(state, playerId)).toBe(curBefore + 250);

    const anyStatusId = Object.keys(campaign.status)[0];
    if (anyStatusId) {
      state = dispatchAction(
        state,
        createDebugManageStatusAction(playerId, 'apply', { statusId: anyStatusId, duration: 10 })
      ).state;
      expect(
        (getComponent(state, playerId, ComponentType.StatusEffects) as StatusEffectsComponent)?.activeEffects.some(
          (e) => e.effectId === anyStatusId
        )
      ).toBe(true);
      state = dispatchAction(state, createDebugManageStatusAction(playerId, 'clear_all')).state;
      expect(
        (getComponent(state, playerId, ComponentType.StatusEffects) as StatusEffectsComponent)?.activeEffects.length ?? 0
      ).toBe(0);
    }

    const existingNeeds = getComponent(state, playerId, ComponentType.Needs) as NeedsComponent | undefined;
    if (existingNeeds) {
      const firstNeedKey = Object.keys(existingNeeds.needs)[0];
      if (firstNeedKey) {
        state = addComponent(state, playerId, {
          ...existingNeeds,
          needs: {
            ...existingNeeds.needs,
            [firstNeedKey]: { ...existingNeeds.needs[firstNeedKey]!, current: 5 }
          }
        });
      }
      state = addTimedThought(state, playerId, {
        thoughtId: 'debug_bad_thought',
        eventSummary: 'Exhausted',
        moodDelta: -15,
        durationTurns: 20
      });
      state = dispatchAction(state, createDebugResetNeedsMoodAction(playerId)).state;
      const afterNeeds = getComponent(state, playerId, ComponentType.Needs) as NeedsComponent;
      if (firstNeedKey) {
        expect(afterNeeds.needs[firstNeedKey]!.current).toBeGreaterThan(5);
      }
      const afterMem = getComponent(state, playerId, ComponentType.Memory) as MemoryComponent | undefined;
      expect((afterMem?.thoughts ?? []).some((t) => (t.moodDelta ?? 0) < 0)).toBe(false);
    }

    const anyFactionId = Object.keys(campaign.factions).find((id) => id !== 'player') ?? 'monsters';
    state = dispatchAction(state, createDebugAdjustFactionStandingAction(playerId, anyFactionId, 40)).state;
    expect((getComponent(state, playerId, ComponentType.Memory) as MemoryComponent).factionStandings[anyFactionId]).toBe(
      40
    );

    const anyDeityId = Object.keys(campaign.deities)[0] ?? 'pelor';
    state = dispatchAction(
      state,
      createDebugAdjustPietyAction(playerId, { deityId: anyDeityId, favorDelta: 35, clearPenance: true, clearWrath: true })
    ).state;
    const afterRel = getComponent(state, playerId, ComponentType.Religion) as ReligionComponent;
    expect(afterRel.deityOrPatronId).toBe(anyDeityId);
    expect(afterRel.favorScore).toBe(35);

    state = recordCrimeBounty(state, {
      jurisdictionId: 'safe_hub_town_law',
      offenderEntityId: playerId,
      deedTags: ['act:theft']
    }).state;
    expect(Object.keys(state.bounties ?? {}).length).toBeGreaterThan(0);
    state = dispatchAction(state, createDebugClearBountiesAction(playerId)).state;
    expect(Object.keys(state.bounties ?? {}).length).toBe(0);

    // Despawn non-player works, despawn player refuses
    state = dispatchAction(state, createDebugDespawnEntityAction(playerId, spawnedFallbackId)).state;
    expect(state.entities.includes(spawnedFallbackId)).toBe(false);
    state = dispatchAction(state, createDebugDespawnEntityAction(playerId, playerId)).state;
    expect(state.entities.includes(playerId)).toBe(true);
    expect(state.messages[state.messages.length - 1]!.text).toContain('Refusing to despawn the player entity');

    // D&D 3.5e live Heal & Restore (penalty-free full recovery) + prepared diagnostics + real XP threshold
    const dnd = buildDnD35eClericTestState(6228);
    let dndState = dnd.state;
    const dndPlayer = dnd.playerId;
    const dndFighter = getComponent(dndState, dndPlayer, ComponentType.Fighter) as FighterComponent;
    dndState = addComponent(dndState, dndPlayer, { ...dndFighter, hp: 1 });
    // Inflict fatigue, ability damage/drain, nonlethal damage, and recent-cast expended prepared slot
    dndState = dispatchAction(
      dndState,
      createDebugManageStatusAction(dndPlayer, 'apply', { statusId: 'fatigued', duration: 20 })
    ).state;
    // Prepare a real level-1 cleric spell via the live spellbook action so preparedSlots is hydrated
    const firstL1ClericSpell =
      Object.keys(dndState.campaign.spells ?? {}).find(
        (id) => dndState.campaign.spells?.[id]?.levelByClass?.cleric === 1
      ) ?? 'cure_light_wounds';
    dndState = prepareSpellIntoSlot(dndState, dndPlayer, 'cleric', firstL1ClericSpell, 'general', 1);
    const dndDataBefore = getDnD35EntityData(dndState, dndPlayer)!;
    const clericBook = dndDataBefore.spellbooksByClass?.cleric;
    expect(clericBook?.preparedSlots?.length ?? 0).toBeGreaterThan(0);
    if (clericBook && clericBook.preparedSlots && clericBook.preparedSlots.length > 0) {
      dndState = setDnD35EntityData(dndState, dndPlayer, {
        ...dndDataBefore,
        nonlethalDamage: 6,
        isStable: false,
        abilityScores: {
          ...dndDataBefore.abilityScores,
          str: { ...dndDataBefore.abilityScores.str, damage: 4, tempPenalty: 2 },
          con: { ...dndDataBefore.abilityScores.con, drain: 2 }
        },
        spellbooksByClass: {
          ...dndDataBefore.spellbooksByClass,
          cleric: {
            ...clericBook,
            preparedSlots: clericBook.preparedSlots.map((slot, idx) =>
              idx === 0 ? { ...slot, expended: true, castTimestampTurn: dndState.globalTurn } : slot
            )
          }
        }
      });
    }

    const diagBeforeRestore = getDnD35eDebugActorDiagnostics(dndState, dndPlayer)!;
    const clericSummaryBefore = diagBeforeRestore.spellbooks?.find((sb) => sb.classId === 'cleric');
    expect(clericSummaryBefore).toBeDefined();
    expect(clericSummaryBefore!.slotsSummary.some((entry) => /^L\d+:(\d+)\/(\d+)$/.test(entry))).toBe(true);
    const firstExpendedLvl = clericBook?.preparedSlots?.[0]?.spellLevel;
    if (firstExpendedLvl !== undefined) {
      const lvlEntry = clericSummaryBefore!.slotsSummary.find((entry) => entry.startsWith(`L${firstExpendedLvl}:`));
      expect(lvlEntry).toBeDefined();
      const [availStr, totalStr] = lvlEntry!.split(':')[1]!.split('/');
      expect(Number(availStr)).toBeLessThan(Number(totalStr));
    }

    const healed = dispatchAction(dndState, createDebugHealAndRestoreAction(dndPlayer)).state;
    const healedFighter = getComponent(healed, dndPlayer, ComponentType.Fighter) as FighterComponent;
    expect(healedFighter.hp).toBe(healedFighter.maxHp);
    expect(healedFighter.hp).toBeGreaterThanOrEqual(dndFighter.maxHp);
    const healedDnd = getDnD35EntityData(healed, dndPlayer)!;
    expect(healedDnd.nonlethalDamage).toBe(0);
    expect(healedDnd.isStable).toBe(true);
    expect(healedDnd.abilityScores.str.damage).toBe(0);
    expect(healedDnd.abilityScores.str.tempPenalty).toBe(0);
    expect(healedDnd.abilityScores.con.drain).toBe(0);
    const healedStatuses = getComponent(healed, dndPlayer, ComponentType.StatusEffects) as
      | StatusEffectsComponent
      | undefined;
    expect((healedStatuses?.activeEffects ?? []).some((e) => e.effectId === 'fatigued')).toBe(false);
    const restoredSlot = healedDnd.spellbooksByClass?.cleric?.preparedSlots?.[0];
    if (restoredSlot) {
      expect(restoredSlot.expended).toBe(false);
      expect(restoredSlot.castTimestampTurn).toBeUndefined();
    }

    // D&D 3.5e level-2 XP threshold is 1000 via RulesetContract.getXpThresholdForLevel
    const withXp = dispatchAction(healed, createDebugGrantXpAction(dndPlayer, 0, { triggerLevelUp: true })).state;
    expect((getComponent(withXp, dndPlayer, ComponentType.Fighter) as FighterComponent).xp).toBeGreaterThanOrEqual(1000);

    consumeDirtyDomains();
    const debugOpen: GameState = { ...withXp, uiMode: UIMode.Debug };
    markDirtyFromStateDiff(withXp, debugOpen);
    expect(isDomainDirty(PresentationDomain.Debug)).toBe(true);
    consumeDirtyDomains();
    markDirtyFromStateDiff(debugOpen, dispatchAction(debugOpen, createDebugGrantCurrencyAction(dndPlayer, 10)).state);
    expect(isDomainDirty(PresentationDomain.Debug)).toBe(true);
  });

  test('1b. Regression invariants: multi-ring spawn, safe cross-area teleport, exact clock jumps, mental break reset, faction clamping & owned-item despawn', () => {
    const campaign = loadCampaignFromDisk('default');
    let state = buildGameState(campaign, 6230);
    const playerId = getPlayerEntityId(state)!;
    const defaults = resolveCampaignDefaults(campaign);

    // Multi-ring spawn supports > 8 entities and rejects out-of-bounds coords
    const countBefore = state.entities.length;
    state = dispatchAction(state, createDebugSpawnEntityAction(playerId, { count: 10 })).state;
    expect(state.entities.length).toBeGreaterThan(countBefore + 8);

    const oobAttempt = dispatchAction(
      state,
      createDebugSpawnEntityAction(playerId, { targetX: -5, targetY: -5, count: 1 })
    ).state;
    expect(oobAttempt.entities.length).toBe(state.entities.length);
    expect(oobAttempt.messages[oobAttempt.messages.length - 1]!.text).toContain('out of bounds');

    // Cross-area teleport without x/y lands on a walkable tile (never hardcoded wall)
    const altAreaId = Object.keys(campaign.areas).find((id) => id !== state.currentAreaId);
    if (altAreaId) {
      state = dispatchAction(state, createDebugTeleportAction(playerId, altAreaId)).state;
      expect(state.currentAreaId).toBe(altAreaId);
      const landedPos = getComponent(state, playerId, ComponentType.Position) as PositionComponent;
      expect(getTileDefAt(state, landedPos.x, landedPos.y, landedPos.z ?? 0)?.walkable).toBe(true);
    }

    // Exact clock jumps: next_day lands at hour 0; next_season lands on day 1 of next season; missing festivals report clearly
    state = dispatchAction(state, createDebugAdvanceClockAction(playerId, 'hours', { hours: 5 })).state;
    const beforeNextDay = readCalendarContext(state);
    state = dispatchAction(state, createDebugAdvanceClockAction(playerId, 'next_day')).state;
    const afterNextDay = readCalendarContext(state);
    expect(afterNextDay.clock.hour).toBe(0);
    expect(afterNextDay.clock.day).toBe(beforeNextDay.clock.day + 1);

    // Advance near end of current season so next_season verifies exact day-1 boundary without simulating 432k turns
    const turnsPerDay = Math.max(1, Math.round(getTurnsPerDay(state)));
    const curDayOfSeason = readCalendarContext(state).seasonal.dayOfSeason;
    const fastForwardDays = Math.max(0, DAYS_PER_SEASON - curDayOfSeason);
    const nearSeasonEndState: GameState = {
      ...state,
      globalTurn: state.globalTurn + fastForwardDays * turnsPerDay
    };
    const beforeSeason = readCalendarContext(nearSeasonEndState).seasonal.season;
    const afterSeasonState = dispatchAction(
      nearSeasonEndState,
      createDebugAdvanceClockAction(playerId, 'next_season')
    ).state;
    const afterSeason = readCalendarContext(afterSeasonState);
    expect(afterSeason.seasonal.season).not.toBe(beforeSeason);
    expect(afterSeason.seasonal.dayOfSeason).toBe(1);

    const noFestState: GameState = {
      ...state,
      campaign: {
        ...state.campaign,
        rules: { ...state.campaign.rules, calendarFestivals: [] }
      }
    };
    const festResult = dispatchAction(noFestState, createDebugAdvanceClockAction(playerId, 'next_festival')).state;
    expect(festResult.globalTurn).toBe(noFestState.globalTurn);
    expect(festResult.messages[festResult.messages.length - 1]!.text).toContain('No calendar festivals');

    // ResetNeedsMood clears activeMentalBreak and stress on MemoryComponent while restoring needs to MAX_NEED_VALUE
    const baseNeeds = getComponent(state, playerId, ComponentType.Needs) as NeedsComponent | undefined;
    const baseMem = getComponent(state, playerId, ComponentType.Memory) as MemoryComponent | undefined;
    if (baseMem) {
      state = addComponent(state, playerId, {
        ...baseMem,
        stress: 95,
        activeMentalBreak: {
          kind: 'catatonic',
          expiresAtTurn: state.globalTurn + 10
        }
      });
    }
    state = dispatchAction(state, createDebugResetNeedsMoodAction(playerId)).state;
    if (baseMem) {
      const resetMem = getComponent(state, playerId, ComponentType.Memory) as MemoryComponent;
      expect(resetMem.activeMentalBreak).toBeUndefined();
      expect(resetMem.stress).toBe(0);
    }
    if (baseNeeds) {
      const firstKey = Object.keys(baseNeeds.needs)[0];
      const resetNeeds = getComponent(state, playerId, ComponentType.Needs) as NeedsComponent;
      if (firstKey) {
        expect(resetNeeds.needs[firstKey]!.current).toBe(MAX_NEED_VALUE);
      }
    }

    // AdjustFactionStanding clamps to [MIN_FACTION_STANDING, MAX_FACTION_STANDING]
    const anyFaction = Object.keys(campaign.factions).find((id) => id !== 'player') ?? 'monsters';
    state = dispatchAction(state, createDebugAdjustFactionStandingAction(playerId, anyFaction, 9999)).state;
    expect((getComponent(state, playerId, ComponentType.Memory) as MemoryComponent).factionStandings[anyFaction]).toBe(
      MAX_FACTION_STANDING
    );
    state = dispatchAction(state, createDebugAdjustFactionStandingAction(playerId, anyFaction, -9999)).state;
    expect((getComponent(state, playerId, ComponentType.Memory) as MemoryComponent).factionStandings[anyFaction]).toBe(
      MIN_FACTION_STANDING
    );

    // DespawnEntity cleans up items owned in target actor's inventory (no orphaned item entities)
    const templateWithItems = defaults.hostileTemplateId ?? Object.keys(campaign.entities)[0]!;
    state = dispatchAction(state, createDebugSpawnEntityAction(playerId, { templateId: templateWithItems, count: 1 })).state;
    const targetActorId = state.entities[state.entities.length - 1]!;
    const anyItemId = Object.keys(campaign.items)[0]!;
    state = dispatchAction(
      state,
      createDebugSpawnItemAction(playerId, anyItemId, { count: 1, toInventory: true })
    ).state;
    const playerInv = getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent;
    const movedItemId = playerInv.items[playerInv.items.length - 1]!;
    state = addComponent(state, playerId, {
      ...playerInv,
      items: playerInv.items.filter((id) => id !== movedItemId)
    });
    const targetInv = (getComponent(state, targetActorId, ComponentType.Inventory) as InventoryComponent | undefined) ?? {
      type: ComponentType.Inventory,
      items: [],
      maxCapacity: 20
    };
    state = addComponent(state, targetActorId, {
      ...targetInv,
      items: [...targetInv.items, movedItemId]
    });
    expect(state.entities.includes(movedItemId)).toBe(true);
    state = dispatchAction(state, createDebugDespawnEntityAction(playerId, targetActorId)).state;
    expect(state.entities.includes(targetActorId)).toBe(false);
    expect(state.entities.includes(movedItemId)).toBe(false);
  });

  test('2. DebugOverlay SSR & Happy-DOM: zero inline styles, dynamic event pills, D&D diagnostics, Alt+E Spawn Picker & live Run stay-open', async () => {
    const dnd = buildDnD35eClericTestState(6229);
    const playerId = dnd.playerId;
    const state: GameState = {
      ...dnd.state,
      uiMode: UIMode.Debug,
      events: [
        ...dnd.state.events,
        { type: GameEventType.EntityMoved, turn: 1, entityId: playerId, x: 2, y: 2, z: 0 }
      ]
    };

    uiStore.syncFromPresenter(state, false, new Set([PresentationDomain.Debug]));

    for (const tabHtml of [
      renderToString(<DebugTelemetryTab state={state} />),
      renderToString(<DebugCommandsTab state={state} playerId={playerId} />),
      renderToString(<DebugActorInspectorTab state={state} playerId={playerId} />),
      renderToString(<DebugSocialTab state={state} playerId={playerId} />)
    ]) {
      expect(tabHtml).not.toContain('style="');
    }

    for (const tab of ['telemetry', 'commands', 'inspector', 'social'] as const) {
      uiStore.requestDebugConsoleFocus({ tab });
      const html = renderToString(<DebugOverlay />);
      if (tab === 'telemetry') {
        for (const evType of Object.values(GameEventType)) {
          expect(html).toContain(evType);
        }
      }
      if (tab === 'inspector') {
        expect(html).toContain('D&amp;D 3.5e Diagnostics');
        expect(html).toContain('Attached ECS Components');
        expect(html).toContain(resolveEntityDisplayName(state, playerId, 'Player'));
      }
      if (tab === 'commands') {
        const decodedHtml = html.replace(/&amp;/g, '&');
        for (const desc of DEBUG_COMMAND_REGISTRY.filter((d) => d.tab === 'commands')) {
          expect(decodedHtml).toContain(desc.label);
        }
      }
    }
    uiStore.clearDebugConsoleFocus();

    // Alt+E (`debug.spawn_entity`) opens Dev Console focused on `debug_spawn_entity` without spawning hardcoded 'orc'
    try {
      savedStateBeforeTest = getGameState();
    } catch {
      savedStateBeforeTest = null;
    }
    const closedState: GameState = { ...state, uiMode: UIMode.Game };
    setGameState(closedState);
    setDebugModeEnabled(true);
    clearInputQueue();

    const win = new Window();
    const keyEv = new win.KeyboardEvent('keydown', { key: 'e', code: 'KeyE', altKey: true }) as unknown as KeyboardEvent;
    expect(handleGameShortcutKey(keyEv, playerId)).toBe(true);
    expect(uiStore.getSnapshot().debugConsoleFocus).toEqual({ tab: 'commands', commandId: 'debug_spawn_entity' });
    expect(getGameState().uiMode).toBe(UIMode.Debug);

    // Mount in Happy-DOM, verify focus highlight and Run keeps console open + executes live + pushes toast
    const prevWin = (globalThis as { window?: unknown }).window;
    const prevDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { window: unknown }).window = win;
    (globalThis as { document: unknown }).document = win.document;
    try {
      const container = win.document.createElement('div');
      win.document.body.appendChild(container);
      uiStore.syncFromPresenter(getGameState(), false, new Set([PresentationDomain.Debug]));
      render(<DebugOverlay />, container as unknown as Element);
      await flushUi();

      const focusedCard = container.querySelector('[data-command-id="debug_spawn_entity"]');
      expect(focusedCard).not.toBeNull();
      expect(focusedCard!.classList.contains('ui-debug-command-card--focused')).toBe(true);

      const revealCard = container.querySelector('[data-command-id="debug_reveal_map"]');
      const runBtn = revealCard?.querySelector('button') as HTMLButtonElement | null;
      expect(runBtn).not.toBeNull();
      const mapExploredBefore = getGameState().map.isFullyExplored;
      expect(mapExploredBefore).toBe(false);
      runBtn!.click();
      await flushUi();

      expect(getGameState().map.isFullyExplored).toBe(true);
      expect(
        uiStore
          .getSnapshot()
          .toasts.some((t) => t.message.includes('Reveal / Hide Map') && t.message.includes('Map Revealed'))
      ).toBe(true);
      expect(getGameState().uiMode).toBe(UIMode.Debug);
      render(null, container as unknown as Element);
    } finally {
      (globalThis as { window?: unknown }).window = prevWin;
      (globalThis as { document?: unknown }).document = prevDoc;
      await win.close();
    }
  });

  test('3. audit-dev-tools parity gate: 0 violations on live repo and detects injected drift on all 4 checks', () => {
    expect(runDevToolsAudit(process.cwd())).toEqual([]);

    // Check 1: detects missing schema key in registry
    const c1 = auditCampaignRegistryParity(process.cwd(), { bogusMissingKey: z.string() });
    expect(c1.some((i) => i.check === 'campaign_registry')).toBe(true);

    // Check 2: detects opaque z.unknown() and unsupported z.intersection() in editor schemas
    const c2 = auditZodFormCoverage([{ rulesetId: 'classic', path: '/testOpaque', schema: z.unknown() }]);
    expect(c2.some((i) => i.check === 'zod_form_coverage')).toBe(true);
    const c2Intersection = auditZodFormCoverage([
      {
        rulesetId: 'classic',
        path: '/testIntersection',
        schema: z.intersection(z.object({ a: z.string() }), z.object({ b: z.number() }))
      }
    ]);
    expect(c2Intersection.some((i) => i.check === 'zod_form_coverage' && i.message.includes('ZodIntersection'))).toBe(
      true
    );

    // Check 3: detects unresolved zRef kind
    const c3 = auditZRefParity(process.cwd(), undefined, undefined, [
      { kind: 'non_existent_ref_kind_xyz', location: '/test/brokenRef' }
    ]);
    expect(c3.some((i) => i.check === 'zref_parity')).toBe(true);

    // Check 4: detects unregistered IntentType.Debug* and invalid shortcutCommandId
    const c4 = auditDebugConsoleParity(process.cwd(), [IntentType.DebugRevealMap, 'DebugUnregisteredPhantom']);
    expect(c4.some((i) => i.check === 'debug_console_parity' && i.location === 'IntentType.DebugUnregisteredPhantom')).toBe(
      true
    );
    const c4BadShortcut = auditDebugConsoleParity(process.cwd(), [IntentType.DebugRevealMap], [
      {
        ...DEBUG_COMMAND_REGISTRY[0]!,
        intentType: IntentType.DebugRevealMap,
        shortcutCommandId: 'debug.nonexistent_shortcut_xyz'
      }
    ]);
    expect(
      c4BadShortcut.some(
        (i) => i.check === 'debug_console_parity' && i.message.includes('debug.nonexistent_shortcut_xyz')
      )
    ).toBe(true);
  });
});
