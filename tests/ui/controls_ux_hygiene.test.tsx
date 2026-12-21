import { afterEach, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToString } from 'preact-render-to-string';
import {
  formatFallbackVerbLabel,
  resolveVerbPresentation,
  sortVerbsForDisplay,
  VERB_METADATA,
  VERBS
} from '../../src/constants/verbs.constants.ts';
import { addComponent, getComponent, getPlayerEntityId } from '../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../src/core/ecs/ecs_item_promoter.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { getGameState, setGameState } from '../../src/core/game-loop.ts';
import { CONSOLE_COMMANDS } from '../../src/core/input/command_catalog.ts';
import { commandRegistry } from '../../src/core/input/command_registry.ts';
import { handleGameplayOrTargetingKey, resetMoveThrottle } from '../../src/core/input/gameplay_input.ts';
import { InputScopeManager } from '../../src/core/input/input_scope_manager.ts';
import { upgradeCommandBindingsForRevision } from '../../src/core/input/keybind_migration.ts';
import { clearInputQueue } from '../../src/core/input_queue.ts';
import { cancelPendingSave } from '../../src/core/persistence_service.ts';
import { PresentationDomain } from '../../src/core/presentation_queue.ts';
import { clearScheduler } from '../../src/core/scheduler.ts';
import {
  applyKeybindPreset,
  clearCommandBindings,
  CURRENT_KEYBIND_REVISION,
  formatPrimaryCommandBinding,
  getBindingsForCommand,
  migrateSettingsPayload,
  rebindCommandSlot,
  resetSettings,
  setDebugModeEnabled
} from '../../src/core/settings.ts';
import {
  formatDiegeticDivineFavor,
  formatDiegeticLoyalty
} from '../../src/rendering/diegetic_descriptors.ts';
import { buildInspectTooltip } from '../../src/rendering/inspect_tooltip.ts';
import { getCartridgeUI } from '../../src/rendering/ui/cartridge_ui_registry.ts';
import { registerClassicUIAdapter } from '../../src/rendering/ui/cartridges/classic/classic_ui_registration.tsx';
import { registerDnD35eUIAdapter } from '../../src/rendering/ui/cartridges/dnd35e/dnd35e_ui_registration.tsx';
import { uiStore } from '../../src/rendering/ui/core/ui_store.ts';
import { ChronosStrip } from '../../src/rendering/ui/hud/ChronosStrip.tsx';
import { TacticalScannerCard } from '../../src/rendering/ui/hud/TacticalScannerCard.tsx';
import { filterFuzzyVerbOptions, VerbMenuPopover } from '../../src/rendering/ui/hud/VerbMenuPopover.tsx';
import { CampaignEndingModal } from '../../src/rendering/ui/menus/CampaignEndingModal.tsx';
import { FactionsModal } from '../../src/rendering/ui/modals/FactionsModal.tsx';
import { HomesteadModal } from '../../src/rendering/ui/modals/HomesteadModal.tsx';
import { NemesisDossierModal } from '../../src/rendering/ui/modals/NemesisDossierModal.tsx';
import { getVerbOptionsForTarget } from '../../src/systems/apply.system.ts';
import { setCompanionStance } from '../../src/systems/companion_commands.system.ts';
import { constructTerrainTile, mineTerrainTile } from '../../src/systems/construction.system.ts';
import { harvestCorpseEntity } from '../../src/systems/corpse.system.ts';
import { applyDisguiseFromTool } from '../../src/systems/disguise.system.ts';
import { triggerVoluntaryRetirement } from '../../src/systems/ending/end_condition.system.ts';
import { consecrateItemLegacy } from '../../src/systems/ending/item_legacy.system.ts';
import { executeFarmingVerb } from '../../src/systems/labor/farming.system.ts';
import { executeHusbandryVerb } from '../../src/systems/labor/pasture.system.ts';
import { toggleSettlementPolicy } from '../../src/systems/labor/settlement.system.ts';
import { igniteLightEmitter, refuelLightEmitter } from '../../src/systems/light_emitter.system.ts';
import { offerAtAltarOrShrine } from '../../src/systems/religion.system.ts';
import { executeSocialAction } from '../../src/systems/social/social_action_executor.ts';
import { adjustDirectedSocialAxis } from '../../src/systems/social/social_graph.system.ts';
import {
  ComponentType,
  type ChronicleComponent,
  type ControllerLinkComponent,
  type HusbandryComponent,
  type InventoryComponent,
  type ItemLegacyComponent,
  type MemoryComponent,
  type PositionComponent,
  type ReligionComponent,
  type TagsComponent
} from '../../src/types/components.types.ts';
import { UIMode, type EntityId, type GameState } from '../../src/types/game-state.types.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';
import { makeKeyEvent } from '../_helpers/ui_dom.ts';

function normalizeChordKey(chord: {
  readonly key?: string | undefined;
  readonly code?: string | undefined;
  readonly ctrl?: boolean | undefined;
  readonly alt?: boolean | undefined;
  readonly shift?: boolean | undefined;
}): string {
  const mods: string[] = [];
  if (chord.ctrl) mods.push('C');
  if (chord.alt) mods.push('A');
  if (chord.shift) mods.push('S');
  const main = chord.code ?? chord.key?.toLowerCase() ?? '';
  return `${mods.join('+')}:${main}`;
}

function hasAboveActorBlockedEffect(state: GameState, actorId: EntityId): boolean {
  return state.visualEffects.some(
    (fx) => fx.anchor === 'above_actor' && fx.dedupeKey === `blocked:${actorId}`
  );
}

describe('Milestone 224: Controls, Keybind & Diegetic UX Coherence Audit', () => {
  const dndCampaign = loadCampaignFromDisk('dnd35e-crypt');
  const classicCampaign = loadCampaignFromDisk('default');

  afterEach(() => {
    resetSettings();
    setDebugModeEnabled(false);
    clearInputQueue();
    clearScheduler();
    cancelPendingSave();
    resetMoveThrottle();
  });

  it('maintains zero keybind conflicts across (classic | dnd35e) x (modern | classic_vi), clean stock keybinds.json, and rev 4 migration', () => {
    expect(CURRENT_KEYBIND_REVISION).toBe(4);
    const homesteadCmd = CONSOLE_COMMANDS.find((c) => c.id === 'panel.homestead');
    expect(homesteadCmd?.defaultBindings).toEqual([{ key: 'o' }]);

    for (const ruleset of ['classic', 'dnd35e'] as const) {
      for (const preset of ['modern', 'classic_vi'] as const) {
        if (ruleset === 'classic') {
          registerClassicUIAdapter();
        } else {
          registerDnD35eUIAdapter();
        }
        applyKeybindPreset(preset);
        const commands = commandRegistry.getAllCommands(ruleset);
        expect(commands.length).toBeGreaterThan(0);

        const seenByScope = new Map<string, string>();
        for (const cmd of commands) {
          expect(['primary', 'secondary', 'tertiary']).toContain(cmd.tier ?? 'secondary');
          const bindings = getBindingsForCommand(cmd.id);
          for (const binding of bindings) {
            for (const scope of cmd.scopes) {
              const key = `${scope}|${normalizeChordKey(binding)}`;
              const existing = seenByScope.get(key);
              expect(existing).toBeUndefined();
              seenByScope.set(key, cmd.id);
            }
          }
        }
      }
    }

    // Rev 4 migration upgrades untouched panel.homestead [o, p] -> [o] and keeps custom user chords
    const migrated = upgradeCommandBindingsForRevision(
      { 'panel.homestead': [{ key: 'o' }, { key: 'p' }], 'panel.quests': [{ key: 'q', alt: true }] },
      3
    );
    expect(migrated['panel.homestead']).toEqual([{ key: 'o' }]);
    expect(migrated['panel.quests']).toEqual([{ key: 'q', alt: true }]);

    // classic_vi migration backfills missing commands from classic_vi defaults (not modern)
    const classicViMigrated = migrateSettingsPayload({
      settingsVersion: 2,
      keybindPreset: 'classic_vi',
      commandBindings: { 'panel.quests': [{ key: 'q', alt: true }] }
    });
    expect(classicViMigrated.keybindPreset).toBe('classic_vi');
    expect(classicViMigrated.keybindRevision).toBe(4);
    expect(classicViMigrated.commandBindings?.['panel.homestead']).toEqual([{ key: 'o' }]);

    // clearCommandBindings clears all bound chords cleanly
    registerDnD35eUIAdapter();
    applyKeybindPreset('modern');
    clearCommandBindings('action.verb_menu');
    expect(getBindingsForCommand('action.verb_menu')).toEqual([]);

    // Stock campaigns have normalized empty keybinds.json
    for (const slug of ['default', 'shroudgarde', 'dnd35e-crypt', 'realms-of-shroudgarde']) {
      const path = resolve('public/data/campaigns', slug, 'keybinds.json');
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
      expect(parsed).toEqual({});
    }
  });

  it('covers all VERBS in VERB_METADATA, sorts custom campaign verbs canonically, and renders grouped VerbMenuPopover', () => {
    for (const verbId of VERBS) {
      expect(VERB_METADATA[verbId]).toBeDefined();
    }
    expect(formatFallbackVerbLabel('custom_ritual_dance')).toBe('Custom Ritual Dance');

    const sorted = sortVerbsForDisplay(['harvest_crop', 'talk', 'attack', 'custom_ritual_dance', 'open']);
    expect(sorted[0]).toBe('attack');
    expect(sorted[1]).toBe('talk');
    expect(sorted.indexOf('custom_ritual_dance')).toBeGreaterThan(sorted.indexOf('open'));

    const state = buildGameState(classicCampaign);
    const playerId = getPlayerEntityId(state)!;
    const pPos = getComponent(state, playerId, ComponentType.Position) as PositionComponent;
    const customState: GameState = {
      ...state,
      campaign: {
        ...state.campaign,
        husbandryVerbs: {
          ...(state.campaign.husbandryVerbs ?? {}),
          groom_coat: {
            id: 'groom_coat',
            label: 'Groom Coat',
            effectHandler: 'care_action',
            cooldownTurns: 50
          }
        }
      }
    };
    const [withCow, cowId] = spawnEntity(customState, 'goblin', pPos.x + 1, pPos.y);
    const cowWithHusbandry = addComponent(withCow, cowId, {
      type: ComponentType.Husbandry,
      isFed: true,
      lastFedTurn: 0,
      quality: 1,
      lastYieldTurnByVerb: {},
      readyYieldByVerb: {},
      lastUpdatedTurn: 0,
      customProfile: {
        feedTags: ['food'],
        yields: [],
        careVerbs: ['groom_coat']
      }
    } satisfies HusbandryComponent);

    const options = getVerbOptionsForTarget(cowWithHusbandry, playerId, { type: 'entity', entityId: cowId });
    expect(options.some((o) => o.verb === 'groom_coat')).toBe(true);
    const pres = resolveVerbPresentation('groom_coat', {
      husbandryVerbs: customState.campaign.husbandryVerbs
    });
    expect(pres.label).toBe('Groom Coat');

    const filtered = filterFuzzyVerbOptions(options, 'groom', {
      husbandryVerbs: customState.campaign.husbandryVerbs
    });
    expect(filtered[0]?.verb).toBe('groom_coat');

    uiStore.syncFromPresenter(
      {
        ...cowWithHusbandry,
        uiMode: UIMode.VerbMenu,
        verbMenu: {
          target: { type: 'entity', entityId: cowId },
          availableVerbs: options.filter((o) => o.valid).map((o) => o.verb),
          verbOptions: options
        }
      },
      false,
      new Set([PresentationDomain.Modals])
    );
    const html = renderToString(<VerbMenuPopover />);
    expect(html).toContain('role="listbox"');
    expect(html).toContain('role="group"');
    expect(html).toContain('Combat &amp; Tactics');
    expect(html).toContain('Farming &amp; Husbandry');
    expect(html).toContain('Groom Coat');
  });

  it('registers UIMode.CampaignEnding scope, HomesteadModal Tabs, dynamic TacticalScannerCard & zero stale copy', () => {
    registerClassicUIAdapter();
    const classicUi = getCartridgeUI('classic');
    const helpTexts = (classicUi?.helpSections ?? []).flatMap((sec) =>
      sec.entries.map((entry) => `${entry.title}: ${entry.summary}`)
    );
    expect(helpTexts.length).toBeGreaterThan(0);
    const joinedHelp = helpTexts.join(' ');
    expect(joinedHelp).toContain('Chronos Strip');
    expect(joinedHelp).not.toContain('Backspace');
    expect(joinedHelp).not.toContain('Shift+O');

    registerDnD35eUIAdapter();
    applyKeybindPreset('modern');
    expect(formatPrimaryCommandBinding('dnd35e:level_up', 'U')).toBe('U');

    const dndState = buildGameState(dndCampaign);
    const manager = new InputScopeManager();
    const endingState: GameState = { ...dndState, uiMode: UIMode.CampaignEnding };
    expect(manager.getActiveScopes(endingState)).toEqual(['active_modal']);

    let escaped = false;
    manager.setCampaignEndingHook({
      onEscape: () => {
        escaped = true;
      }
    });
    expect(manager.dispatchKeyEvent(makeKeyEvent('Escape'), endingState)).toBe(true);
    expect(escaped).toBe(true);
    manager.setCampaignEndingHook(null);

    uiStore.syncFromPresenter({ ...dndState, uiMode: UIMode.Homestead }, false, new Set([PresentationDomain.Modals]));
    const homesteadHtml = renderToString(<HomesteadModal />);
    expect(homesteadHtml).toContain('role="tablist"');
    expect(homesteadHtml).not.toContain('Growth x');

    // ChronosStrip has no stale Backspace shortcut hint
    const dndPlayerId = getPlayerEntityId(dndState)!;
    const chronosHtml = renderToString(<ChronosStrip state={dndState} playerId={dndPlayerId} isHudFocused={false} />);
    expect(chronosHtml).toContain('Turn-Based');
    expect(chronosHtml).not.toContain('Backspace');

    // TacticalScannerCard dynamically projects live keybindings via <Keycap />
    uiStore.setInspectTooltip(null);
    const defaultScannerHtml = renderToString(<TacticalScannerCard isHudFocused={false} />);
    expect(defaultScannerHtml).toContain('ui-kbd');
    expect(defaultScannerHtml).toContain('>X<');

    rebindCommandSlot('action.inspect', 0, { key: 'l' }, false);
    const reboundScannerHtml = renderToString(<TacticalScannerCard isHudFocused={false} />);
    expect(reboundScannerHtml).toContain('>L<');
  });

  it('gates raw social, psychology, morality, and colony numbers behind debugModeEnabled using canonical thresholds', () => {
    // Canonical simulation threshold alignment (DEITY_FAVOR_* and *_LOYALTY_*)
    expect(formatDiegeticDivineFavor(65, false)).toBe('Chosen');
    expect(formatDiegeticDivineFavor(65, true)).toBe('Chosen (65)');
    expect(formatDiegeticDivineFavor(-40, false)).toBe('Disfavored');
    expect(formatDiegeticDivineFavor(-45, false)).toBe('Anathema');
    expect(formatDiegeticLoyalty(65, false)).toBe('Loyal');
    expect(formatDiegeticLoyalty(80, false)).toBe('Devoted');
    expect(formatDiegeticLoyalty(25, false)).toBe('Neutral');
    expect(formatDiegeticLoyalty(30, false)).toBe('Loyal');

    const state = buildGameState(classicCampaign);
    const playerId = getPlayerEntityId(state)!;
    const pPos = getComponent(state, playerId, ComponentType.Position) as PositionComponent;
    const [withNpc, npcId] = spawnEntity(state, 'goblin', pPos.x + 1, pPos.y);

    let testState = addComponent(withNpc, npcId, {
      type: ComponentType.Memory,
      grudges: [],
      factionStandings: {},
      facts: [],
      knowledge: {
        secret_plot: { id: 'secret_plot', summary: 'Secret plot', category: 'lore', turnLearned: 0 }
      },
      facets: { trust: 85, greed: 12 },
      stress: 72,
      thoughts: [{ turn: 1, eventSummary: 'Witnessed battle', stressDelta: 12 }],
      mood: 32,
      moodTier: 'stressed'
    } satisfies MemoryComponent);
    testState = addComponent(testState, npcId, {
      type: ComponentType.Tags,
      tags: ['nemesis', 'role:resident']
    } satisfies TagsComponent);
    testState = addComponent(testState, npcId, {
      type: ComponentType.Chronicle,
      pis: 80,
      scars: [],
      coreMemories: [],
      eventExcerpts: []
    } satisfies ChronicleComponent);

    const prevPlayerMemory = getComponent(testState, playerId, ComponentType.Memory) as MemoryComponent | undefined;
    testState = addComponent(testState, playerId, {
      type: ComponentType.Memory,
      grudges: prevPlayerMemory?.grudges ?? [],
      facts: prevPlayerMemory?.facts ?? [],
      knowledge: prevPlayerMemory?.knowledge ?? {},
      factionStandings: {
        ...(prevPlayerMemory?.factionStandings ?? {}),
        town: 35
      },
      fame: 88,
      infamy: 12
    } satisfies MemoryComponent);

    const firstDeityId = Object.keys(testState.campaign.deities ?? {})[0];
    if (firstDeityId) {
      testState = addComponent(testState, playerId, {
        type: ComponentType.Religion,
        deityOrPatronId: firstDeityId,
        favorScore: 65,
        penanceDebt: 0,
        taboosViolated: []
      } satisfies ReligionComponent);
    }

    // Create and consecrate a real heirloom item in player's inventory with fameScore 42
    const equippableItemId = Object.values(testState.campaign.items).find((it) => it.equippable)?.id;
    expect(equippableItemId).toBeDefined();
    const [withSword, swordId] = spawnItem(testState, equippableItemId!, pPos.x, pPos.y);
    const inv = getComponent(withSword, playerId, ComponentType.Inventory) as InventoryComponent | undefined;
    testState = addComponent(withSword, playerId, {
      type: ComponentType.Inventory,
      items: [...(inv?.items ?? []), swordId],
      capacity: inv?.capacity ?? 20
    } satisfies InventoryComponent);
    const consecrated = consecrateItemLegacy(testState, playerId, swordId, { isHeirloom: true });
    expect(consecrated.consecrated).toBe(true);
    const legacyComp = getComponent(consecrated.state, swordId, ComponentType.ItemLegacy) as ItemLegacyComponent;
    testState = addComponent(consecrated.state, swordId, {
      ...legacyComp,
      fameScore: 42
    } satisfies ItemLegacyComponent);

    testState = {
      ...testState,
      map: { ...testState.map, isFullyExplored: true },
      inspectMode: { active: true, x: pPos.x + 1, y: pPos.y }
    };

    // Real live voluntary retirement into UIMode.CampaignEnding
    const retiredState = triggerVoluntaryRetirement(testState);
    expect(retiredState.uiMode).toBe(UIMode.CampaignEnding);

    // 1. Debug Mode OFF -> strictly diegetic labels, zero raw numbers
    setDebugModeEnabled(false);
    const tooltipOff = buildInspectTooltip(testState, 0, 0, testState.map.width, testState.map.height);
    const stressOff = tooltipOff.sections.find((s) => s.type === 'stat' && s.label === 'Stress');
    expect(stressOff?.value).toBe('Strained');
    const knowledgeOff = tooltipOff.sections.find((s) => s.type === 'desc' && s.value.startsWith('Knowledge:'));
    expect(knowledgeOff).toBeUndefined();

    uiStore.syncFromPresenter({ ...testState, uiMode: UIMode.Factions }, false, new Set([PresentationDomain.Modals]));
    const factionsOffHtml = renderToString(<FactionsModal />);
    expect(factionsOffHtml).toContain('Amicable');
    expect(factionsOffHtml).not.toContain('Amicable (35)');

    uiStore.syncFromPresenter({ ...testState, uiMode: UIMode.Dossier }, false, new Set([PresentationDomain.Modals]));
    const nemesisOffHtml = renderToString(<NemesisDossierModal />);
    expect(nemesisOffHtml).toContain('Strained');
    expect(nemesisOffHtml).toContain('Notorious');
    expect(nemesisOffHtml).not.toContain('72/100');
    expect(nemesisOffHtml).not.toContain('PIS 80');
    expect(nemesisOffHtml).not.toContain('+12 Stress');

    uiStore.syncFromPresenter(retiredState, false, new Set([PresentationDomain.Modals]));
    const endingOffHtml = renderToString(<CampaignEndingModal />);
    expect(endingOffHtml).toContain('Reputation &amp; Standing:');
    expect(endingOffHtml).toContain('Renowned');
    expect(endingOffHtml).toContain('Well-Known');
    expect(endingOffHtml).not.toContain('Renowned (88)');
    expect(endingOffHtml).not.toContain('Well-Known (42)');
    if (firstDeityId) {
      expect(endingOffHtml).toContain('Chosen');
      expect(endingOffHtml).not.toContain('Chosen (65)');
    }

    // 2. Debug Mode ON -> raw figures appear cleanly across all audited surfaces
    setDebugModeEnabled(true);
    const tooltipOn = buildInspectTooltip(testState, 0, 0, testState.map.width, testState.map.height);
    const stressOn = tooltipOn.sections.find((s) => s.type === 'stat' && s.label === 'Stress');
    expect(stressOn?.value).toContain('72/100');
    const knowledgeOn = tooltipOn.sections.find((s) => s.type === 'desc' && s.value.startsWith('Knowledge:'));
    expect(knowledgeOn?.value).toContain('secret_plot');

    uiStore.syncFromPresenter({ ...testState, uiMode: UIMode.Factions }, false, new Set([PresentationDomain.Modals]));
    const factionsOnHtml = renderToString(<FactionsModal />);
    expect(factionsOnHtml).toContain('Amicable (35)');

    uiStore.syncFromPresenter({ ...testState, uiMode: UIMode.Dossier }, false, new Set([PresentationDomain.Modals]));
    const nemesisOnHtml = renderToString(<NemesisDossierModal />);
    expect(nemesisOnHtml).toContain('72/100');
    expect(nemesisOnHtml).toContain('PIS 80');
    expect(nemesisOnHtml).toContain('+12 Stress');

    uiStore.syncFromPresenter(retiredState, false, new Set([PresentationDomain.Modals]));
    const endingOnHtml = renderToString(<CampaignEndingModal />);
    expect(endingOnHtml).toContain('Renowned (88)');
    expect(endingOnHtml).toContain('Well-Known (42)');
    if (firstDeityId) {
      expect(endingOnHtml).toContain('Chosen (65)');
    }
  });

  it('emits reportActorActionBlocked above-actor VFX for player failures while keeping non-player AI ticks silent', () => {
    const state = buildGameState(classicCampaign);
    const playerId = getPlayerEntityId(state)!;
    const pPos = getComponent(state, playerId, ComponentType.Position) as PositionComponent;
    const [withNpc, npcId] = spawnEntity(state, 'goblin', pPos.x + 1, pPos.y);
    const [withOther, otherId] = spawnEntity(withNpc, 'goblin', pPos.x + 2, pPos.y);

    // 1. Out-of-reach inspect Enter -> player blocked feedback
    const inspectState: GameState = {
      ...withOther,
      inspectMode: { active: true, x: Math.min(withOther.map.width - 1, pPos.x + 6), y: pPos.y }
    };
    setGameState(inspectState);
    handleGameplayOrTargetingKey(makeKeyEvent('Enter', { code: 'Enter' }), getGameState(), playerId);
    expect(hasAboveActorBlockedEffect(getGameState(), playerId)).toBe(true);

    // 2. Social action blocked (player vs non-player)
    const socialPlayer = executeSocialAction(withOther, playerId, npcId, 'nonexistent_action');
    expect(socialPlayer.success).toBe(false);
    expect(hasAboveActorBlockedEffect(socialPlayer.state, playerId)).toBe(true);

    const socialAi = executeSocialAction(withOther, npcId, otherId, 'nonexistent_action');
    expect(socialAi.success).toBe(false);
    expect(socialAi.state.visualEffects.length).toBe(0);

    // 3. Altar offer blocked
    const altarFail = offerAtAltarOrShrine(withOther, playerId, npcId, otherId);
    expect(altarFail.success).toBe(false);
    expect(hasAboveActorBlockedEffect(altarFail.state, playerId)).toBe(true);

    // 4. Companion command refusal (broken loyalty -> battle authority 'none')
    let disloyalLinked = addComponent(withOther, npcId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: playerId,
      role: 'follower',
      stance: 'defensive'
    } satisfies ControllerLinkComponent);
    disloyalLinked = adjustDirectedSocialAxis(disloyalLinked, npcId, playerId, 'loyalty', -60);
    const refused = setCompanionStance(disloyalLinked, npcId, 'aggressive');
    expect(hasAboveActorBlockedEffect(refused, playerId)).toBe(true);

    // 5. Settlement unknown policy blocked
    const policyFail = toggleSettlementPolicy(withOther, 'unknown_policy_xyz');
    expect(policyFail.enabled).toBe(false);
    expect(hasAboveActorBlockedEffect(policyFail.state, playerId)).toBe(true);

    // 6. Farming blocked (missing seed & untilled harvest; silent for AI)
    const withCrop: GameState = {
      ...withOther,
      campaign: {
        ...withOther.campaign,
        crops: {
          ...(withOther.campaign.crops ?? {}),
          test_wheat: {
            id: 'test_wheat',
            name: 'Test Wheat',
            seedItemId: 'missing_seed_id',
            harvestItemId: 'ration',
            growthDays: 2,
            baseYield: 1,
            regrows: false,
            preferredSeasons: []
          }
        }
      }
    };
    const farmPlayer = executeFarmingVerb(
      withCrop,
      playerId,
      'sow',
      { x: pPos.x, y: pPos.y, z: 0 },
      { cropId: 'test_wheat' }
    );
    expect(farmPlayer.success).toBe(false);
    expect(hasAboveActorBlockedEffect(farmPlayer.state, playerId)).toBe(true);

    const farmUntilled = executeFarmingVerb(withCrop, playerId, 'harvest_crop', { x: pPos.x, y: pPos.y, z: 0 });
    expect(farmUntilled.success).toBe(false);
    expect(hasAboveActorBlockedEffect(farmUntilled.state, playerId)).toBe(true);

    const farmAi = executeFarmingVerb(
      withCrop,
      npcId,
      'sow',
      { x: pPos.x, y: pPos.y, z: 0 },
      { cropId: 'test_wheat' }
    );
    expect(farmAi.success).toBe(false);
    expect(farmAi.state.visualEffects.length).toBe(0);

    // 7. Pasture breed (no mate) & hungry yield blocked
    const withLivestock = addComponent(withOther, npcId, {
      type: ComponentType.Husbandry,
      isFed: false,
      lastFedTurn: 0,
      quality: 1,
      lastYieldTurnByVerb: {},
      readyYieldByVerb: { milk: true },
      lastUpdatedTurn: 0,
      customProfile: {
        feedTags: ['hay'],
        yields: [{ verb: 'milk', itemId: 'ration', intervalTurns: 10, baseCount: 1, requiresFed: true }]
      }
    } satisfies HusbandryComponent);
    const pastureFail = executeHusbandryVerb(withLivestock, playerId, 'breed', npcId);
    expect(pastureFail.success).toBe(false);
    expect(hasAboveActorBlockedEffect(pastureFail.state, playerId)).toBe(true);

    const pastureHungry = executeHusbandryVerb(withLivestock, playerId, 'milk', npcId);
    expect(pastureHungry.success).toBe(false);
    expect(hasAboveActorBlockedEffect(pastureHungry.state, playerId)).toBe(true);

    // 8. Construction / Mining blocked
    const mineFail = mineTerrainTile(withOther, playerId, pPos.x, pPos.y, 0);
    expect(mineFail.success).toBe(false);
    expect(hasAboveActorBlockedEffect(mineFail.state, playerId)).toBe(true);

    const buildFail = constructTerrainTile(withOther, playerId, pPos.x, pPos.y, 0, 'nonexistent_blueprint');
    expect(buildFail.success).toBe(false);
    expect(hasAboveActorBlockedEffect(buildFail.state, playerId)).toBe(true);

    // 9. Corpse harvest, Light ignite/refuel & Disguise blocked
    const corpseFail = harvestCorpseEntity(withOther, playerId, npcId);
    expect(corpseFail.success).toBe(false);
    expect(hasAboveActorBlockedEffect(corpseFail.state, playerId)).toBe(true);

    const lightFail = igniteLightEmitter(withOther, playerId, npcId);
    expect(lightFail.success).toBe(false);
    expect(hasAboveActorBlockedEffect(lightFail.state, playerId)).toBe(true);

    const refuelFail = refuelLightEmitter(withOther, playerId, npcId, otherId);
    expect(refuelFail.success).toBe(false);
    expect(hasAboveActorBlockedEffect(refuelFail.state, playerId)).toBe(true);

    const disguiseFail = applyDisguiseFromTool(withOther, playerId, { type: 'self' }, otherId);
    expect(disguiseFail.success).toBe(false);
    expect(hasAboveActorBlockedEffect(disguiseFail.state, playerId)).toBe(true);

    const disguiseAi = applyDisguiseFromTool(withOther, npcId, { type: 'self' }, otherId);
    expect(disguiseAi.success).toBe(false);
    expect(disguiseAi.state.visualEffects.length).toBe(0);
  });
});
