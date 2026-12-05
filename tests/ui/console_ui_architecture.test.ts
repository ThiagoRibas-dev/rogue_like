import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'bun:test';
import { getComponent } from '../../src/core/ecs/ecs_core.ts';
import {
  getConsoleThemeMode,
  getConsoleThemeTokens,
  resolveEffectiveConsoleTheme,
  setConsoleThemeMode,
  subscribeConsoleThemeChange
} from '../../src/rendering/ui/core/console_theme.ts';
import { getAttributionCardItems } from '../../src/rendering/ui/settings_attributions.ts';
import { DefaultSciFiUIAdapter } from '../../src/rulesets/classic/ui/classic_ui_adapter.ts';
import { createAbilityScoreState } from '../../src/rulesets/dnd35e/abilities.ts';
import { applyCharacterCreationToPlayer } from '../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { applyPermanentLevelDrainToActor } from '../../src/rulesets/dnd35e/level_ledger.ts';
import { getDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { type DnD35ExtendedActorData, DnD35UIAdapter } from '../../src/rulesets/dnd35e/ui/dnd35e_ui_adapter.ts';
import { ComponentType } from '../../src/types/components.types.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

describe('Console UI Architecture & Cartridge Adapter Suite', () => {
  let dndContentWarmed = false;
  const ensureDnD35Loaded = (): void => {
    if (dndContentWarmed) return;
    getDnD35SystemContent(loadCampaignFromDisk('dnd35e-crypt'));
    dndContentWarmed = true;
  };
  it('toggles ConsoleThemeMode and updates skin tokens dynamically across all 3 unified themes', () => {
    setConsoleThemeMode('parchment');
    expect(getConsoleThemeMode()).toBe('parchment');
    let tokens = getConsoleThemeTokens();
    expect(tokens.mode).toBe('parchment');
    expect(tokens.bgCanvas).toBe('#1a1410');

    let notifiedMode = '';
    const unsubscribe = subscribeConsoleThemeChange((mode) => {
      notifiedMode = mode;
    });

    setConsoleThemeMode('retro-crt');
    expect(getConsoleThemeMode()).toBe('retro-crt');
    expect(notifiedMode).toBe('retro-crt');
    tokens = getConsoleThemeTokens();
    expect(tokens.mode).toBe('retro-crt');
    expect(tokens.bgCanvas).toBe('#0a0f12');

    setConsoleThemeMode('obsidian-brass');
    expect(getConsoleThemeMode()).toBe('obsidian-brass');
    expect(notifiedMode).toBe('obsidian-brass');
    tokens = getConsoleThemeTokens();
    expect(tokens.mode).toBe('obsidian-brass');
    expect(tokens.bgCanvas).toBe('#050507');

    expect(resolveEffectiveConsoleTheme('auto')).toBe('obsidian-brass');
    expect(resolveEffectiveConsoleTheme('auto', 'retro-crt')).toBe('retro-crt');
    expect(resolveEffectiveConsoleTheme('obsidian-brass', 'parchment')).toBe('obsidian-brass');

    unsubscribe();
  });

  it('defines every referenced --ui-* CSS token in tokens.css and theme stylesheets', () => {
    const collectFiles = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = join(dir, entry.name);
        return entry.isDirectory() ? collectFiles(full) : [full];
      });

    const referenced = new Set<string>();
    for (const file of collectFiles(join(process.cwd(), 'src'))) {
      const content = readFileSync(file, 'utf-8');
      for (const match of content.matchAll(/var\((--ui-[a-z0-9-]+)/g)) {
        if (match[1]) referenced.add(match[1]);
      }
    }

    const defined = new Set<string>();
    const tokenFiles = [
      join(process.cwd(), 'src/styles/tokens.css'),
      ...collectFiles(join(process.cwd(), 'src/styles/themes'))
    ];
    for (const file of tokenFiles) {
      const content = readFileSync(file, 'utf-8');
      for (const match of content.matchAll(/^\s*(--ui-[a-z0-9-]+)\s*:/gm)) {
        if (match[1]) defined.add(match[1]);
      }
    }

    const missing = [...referenced].filter((token) => !defined.has(token)).sort();
    expect(missing).toEqual([]);
  }, 15_000);

  it('evaluates D&D 3.5e Cartridge UI Adapter stats and build-driven stances', () => {
    ensureDnD35Loaded();
    const adapter = new DnD35UIAdapter();
    expect(adapter.rulesetId).toBe('dnd35e');
    expect(adapter.defaultThemeMode).toBe('parchment');

    const dummyActor: DnD35ExtendedActorData = {
      name: 'Valen',
      raceId: 'human',
      alignment: 'NG',
      abilityScores: {
        str: createAbilityScoreState(14),
        dex: createAbilityScoreState(21),
        con: createAbilityScoreState(16),
        int: createAbilityScoreState(16),
        wis: createAbilityScoreState(10),
        cha: createAbilityScoreState(12)
      },
      tracks: [
        {
          trackId: 'swashbuckler',
          levels: 12,
          hitDieSides: 10,
          babCurve: 'full',
          fortCurve: 'good',
          refCurve: 'poor',
          willCurve: 'poor',
          skillPointsPerLevel: 4
        },
        {
          trackId: 'duelist',
          levels: 3,
          hitDieSides: 10,
          babCurve: 'full',
          fortCurve: 'poor',
          refCurve: 'good',
          willCurve: 'poor',
          skillPointsPerLevel: 4
        }
      ],
      skillRanks: { tumble: 15, search: 10 },
      feats: ['power_attack', 'weapon_finesse'],
      scalingPools: { animal_companion_effective_level: 4 },
      resourcePools: {
        type: ComponentType.ResourcePool,
        pools: {
          turn_undead: {
            current: 4,
            max: 4,
            resetOnRest: true,
            label: 'Turn Undead',
            refreshCycle: 'rest_8h'
          }
        }
      },
      goldCurrency: 21386
    };

    const sheet = adapter.getCharacterSheetData(dummyActor);
    expect(sheet.name).toBe('Valen');
    expect(sheet.levelSummary).toBe('swashbuckler 12 / duelist 3');
    expect(sheet.attributes.find((a) => a.id === 'dex')?.score).toBe(21);
    expect(sheet.attributes.find((a) => a.id === 'dex')?.modifier).toBe(5);
    expect(sheet.savingThrows.length).toBe(3);

    const inv = adapter.getInventoryData(dummyActor);
    expect(inv.stashItems.length).toBe(0);
    expect(inv.currentWeightLbs).toBe(0);
    expect(inv.goldCurrency).toBe(21386);

    // Actor has power_attack and explicit turn_undead ResourcePool, NOT combat_expertise or passive scalingPools modes
    const hotbar = adapter.getHotbarData(dummyActor);
    expect(hotbar.stanceModes.some((s) => s.id === 'power_attack' && s.maxNumericValue === 15)).toBe(true);
    expect(hotbar.stanceModes.some((s) => s.id === 'combat_expertise')).toBe(false);
    expect(hotbar.stanceModes.some((s) => s.id === 'fighting_defensively')).toBe(true);
    expect(hotbar.stanceModes.some((s) => s.id === 'pool:turn_undead')).toBe(false);
    expect(hotbar.stanceModes.some((s) => s.id === 'pool:animal_companion_effective_level')).toBe(false);
    expect(
      hotbar.slots.some(
        (sl) =>
          sl.actionPayload?.kind === 'ability' &&
          sl.actionPayload.id === 'turn_undead' &&
          sl.label.includes('(4/4)')
      )
    ).toBe(true);
    expect(hotbar.slots.some((sl) => sl.actionPayload?.kind === 'skill' && sl.actionPayload.id === 'search')).toBe(
      true
    );
  }, 15_000);

  it('hydrates declared ResourcePoolComponent entries without projecting passive Druid scalingPools to hotbar modes', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const adapter = new DnD35UIAdapter();

    const druidBase = buildGameState(campaign);
    const druidId = druidBase.entities.find((id) => getComponent(druidBase, id, ComponentType.Player) !== undefined)!;
    const druidState = applyCharacterCreationToPlayer(druidBase, druidId, {
      raceId: 'human',
      classId: 'druid',
      alignment: 'neutral_good',
      abilityMethod: 'point_buy',
      pointBuyBudget: 25,
      baseAbilityScores: { str: 10, dex: 12, con: 14, int: 10, wis: 16, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { handle_animal: 4, survival: 4 },
      selectedFeats: ['spell_focus_conjuration'],
      knownSpells: [],
      equipmentPackageId: 'druid_standard',
      animalCompanionId: 'wolf'
    });
    const druidDnd = getDnD35EntityData(druidState, druidId);
    expect(druidDnd.scalingPools?.animal_companion_effective_level).toBe(1);
    const druidHotbar = adapter.getHotbarData({
      ...druidDnd,
      resourcePools: getComponent(druidState, druidId, ComponentType.ResourcePool)
    });
    expect(druidHotbar.stanceModes.some((s) => s.id === 'pool:animal_companion_effective_level')).toBe(false);

    const clericBase = buildGameState(campaign);
    const clericId = clericBase.entities.find((id) => getComponent(clericBase, id, ComponentType.Player) !== undefined)!;
    const clericState = applyCharacterCreationToPlayer(clericBase, clericId, {
      raceId: 'human',
      classId: 'cleric',
      alignment: 'lawful_good',
      abilityMethod: 'point_buy',
      pointBuyBudget: 25,
      baseAbilityScores: { str: 14, dex: 10, con: 14, int: 10, wis: 16, cha: 14 },
      selectedAcfs: [],
      domains: ['healing', 'sun'],
      prohibitedSchools: [],
      skillRanks: { concentration: 4, knowledge_religion: 4 },
      selectedFeats: ['extra_turning'],
      knownSpells: [],
      equipmentPackageId: 'cleric_standard'
    });
    const clericPools = getComponent(clericState, clericId, ComponentType.ResourcePool);
    // 3 base + 2 CHA + 4 Extra Turning = 9
    expect(clericPools?.pools.turn_undead?.max).toBe(9);
    const clericHotbar = adapter.getHotbarData({
      ...getDnD35EntityData(clericState, clericId),
      resourcePools: clericPools
    });
    expect(clericHotbar.stanceModes.some((s) => s.id === 'pool:turn_undead')).toBe(false);
    expect(
      clericHotbar.slots.some(
        (sl) =>
          sl.actionPayload?.kind === 'ability' &&
          sl.actionPayload.id === 'turn_undead' &&
          sl.label.includes('(9/9)')
      )
    ).toBe(true);

    // Inventory projection excludes equipped items from stashItems while preserving weight and hotkey indices
    const clericInvModel = adapter.getInventoryData({ state: clericState, entityId: clericId });
    expect(clericInvModel.stashItems.every((it) => !it.isEquipped)).toBe(true);
    expect(clericInvModel.currentWeightLbs).toBeGreaterThan(0);
    const rawInv = getComponent(clericState, clericId, ComponentType.Inventory);
    for (const stashItem of clericInvModel.stashItems) {
      expect(stashItem.inventoryIndex).toBeDefined();
      expect(rawInv?.items[stashItem.inventoryIndex!]).toBe(stashItem.entityId);
      if (stashItem.inventoryIndex! < 26) {
        expect(stashItem.hotkeyLabel).toBe(String.fromCharCode(97 + stashItem.inventoryIndex!));
      }
    }

    const drained = applyPermanentLevelDrainToActor(clericState, clericId, 1);
    expect(drained.success).toBe(true);
    const drainedPools = getComponent(drained.state, clericId, ComponentType.ResourcePool);
    expect(drainedPools?.pools.turn_undead).toBeUndefined();
    expect(drainedPools?.pools.domain_greater_turning?.max).toBe(1);
  });

  it('evaluates Default / Classic Cartridge UI Adapter models without fake items', () => {
    const adapter = new DefaultSciFiUIAdapter();
    expect(adapter.rulesetId).toBe('default');
    expect(adapter.defaultThemeMode).toBe('retro-crt');

    const sheet = adapter.getCharacterSheetData({ name: 'Ranger', level: 5, attack: 14, defense: 12 });
    expect(sheet.name).toBe('Ranger');
    expect(sheet.levelSummary).toBe('Level 5');
    expect(sheet.babTotal).toBe(14);

    const inv = adapter.getInventoryData({});
    expect(inv.stashItems.length).toBe(0);
    expect(inv.currentWeightLbs).toBe(0);
  });

  it('safely handles empty or partial actor payloads in DnD35UIAdapter without injecting fake gear', () => {
    const adapter = new DnD35UIAdapter();

    const emptySheet = adapter.getCharacterSheetData({});
    expect(emptySheet.name).toBe('Adventurer');
    expect(emptySheet.attributes.find((a) => a.id === 'str')?.score).toBe(10);
    expect(emptySheet.attributes.find((a) => a.id === 'str')?.modifier).toBe(0);
    expect((emptySheet.attackGroups ?? []).length).toBe(1);
    expect(emptySheet.attackGroups?.[0]?.label).toBe('Unarmed Strike');
    expect((emptySheet.skillRows ?? []).length).toBe(0);
    expect((emptySheet.featureEntries ?? []).length).toBe(0);

    const emptyInv = adapter.getInventoryData({});
    expect(emptyInv.maxWeightLbs).toBe(100);
    expect(emptyInv.goldCurrency).toBe(0);
    expect(emptyInv.stashItems.length).toBe(0);
    expect(emptyInv.equippedSlots.main_hand).toBeNull();
    expect((emptyInv.anatomicalSlots ?? []).length).toBe(12);
  });

  it('projects dynamic anatomical slots for extra limbs and suppressed Wild Shape slots from actor equipmentSlots', () => {
    const adapter = new DnD35UIAdapter();

    const marilithInv = adapter.getInventoryData({
      anatomyBodyPlan: 'marilith_6arm',
      equipmentSlots: [
        { id: 'main_hand', slotType: 'main_hand', equippedItem: null },
        { id: 'off_hand', slotType: 'off_hand', equippedItem: null },
        { id: 'arm_3_hand', slotType: 'off_hand', equippedItem: null },
        { id: 'arm_4_hand', slotType: 'off_hand', equippedItem: null },
        { id: 'tail_slap', slotType: 'held', equippedItem: null }
      ]
    });
    const slots = marilithInv.anatomicalSlots ?? [];
    expect(slots.length).toBe(5);
    expect(slots.filter((s) => s.isExtraLimb).length).toBe(3);

    const wolfInv = adapter.getInventoryData({
      anatomyBodyPlan: 'quadruped',
      equipmentSlots: [
        { id: 'main_hand', slotType: 'main_hand', equippedItem: null, suppressed: true },
        { id: 'torso', slotType: 'torso', equippedItem: null, suppressed: true },
        { id: 'neck', slotType: 'neck', equippedItem: null, suppressed: false }
      ]
    });
    const wolfSlots = wolfInv.anatomicalSlots ?? [];
    expect(wolfSlots.filter((s) => s.suppressed).length).toBe(2);
  });

  it('provides persistent hotbar model with conditional feat steppers and spellbook slots via Cartridge UI Adapters', () => {
    const dndAdapter = new DnD35UIAdapter();
    const casterActor: DnD35ExtendedActorData = {
      feats: ['combat_expertise'],
      tracks: [
        {
          trackId: 'wizard',
          levels: 5,
          hitDieSides: 4,
          babCurve: 'half',
          fortCurve: 'poor',
          refCurve: 'poor',
          willCurve: 'good',
          skillPointsPerLevel: 2
        }
      ],
      spellbooksByClass: {
        wizard: {
          classId: 'wizard',
          castingMode: 'prepared',
          castingTradition: 'arcane',
          spellAcquisitionMode: 'spellbook_scribed',
          governingAbility: 'int',
          effectiveCasterLevel: 5,
          maxCastableSpellLevel: 3,
          knownSpellIds: ['fireball', 'magic_missile'],
          preparedSpellIds: ['fireball', 'magic_missile'],
          spellsPerDay: { '1': 3, '3': 1 }
        }
      }
    };

    const dndHotbar = dndAdapter.getHotbarData(casterActor);
    expect(dndHotbar.slots.length).toBe(12);
    expect(dndHotbar.stanceModes.some((s) => s.id === 'combat_expertise' && s.maxNumericValue === 2)).toBe(true);
    expect(dndHotbar.stanceModes.some((s) => s.id === 'power_attack')).toBe(false);
    expect(dndHotbar.slots[0]?.actionPayload?.kind).toBe('spell');
    expect(dndHotbar.slots[0]?.actionPayload?.id).toBe('fireball');
    expect((dndHotbar.actionPips ?? []).length).toBe(4);
  });

  it('includes Wizards of the Coast System Reference Document v3.5 OGL v1.0a attribution in Settings Credits', () => {
    const items = getAttributionCardItems(null);
    const srdEntry = items.find((item) => item.id === 'srd35-ogl');
    expect(srdEntry).toBeDefined();
    expect(srdEntry?.attribution.author).toBe('Wizards of the Coast, Inc.');
    expect(srdEntry?.attribution.license).toBe('Open Game License v1.0a (OGL)');
    expect(srdEntry?.attribution.sourceUrl).toBe('https://www.d20srd.org/index.htm');
    expect(srdEntry?.attribution.licenseUrl).toBe('https://www.d20srd.org/ogl.htm');
    expect(
      srdEntry?.attribution.restrictions?.some((line) =>
        line.includes('Open Game License v 1.0a Copyright 2000, Wizards of the Coast, Inc.')
      )
    ).toBe(true);
    expect(
      srdEntry?.attribution.restrictions?.some((line) =>
        line.includes('System Reference Document Copyright 2000-2003, Wizards of the Coast, Inc.')
      )
    ).toBe(true);
  });
});
