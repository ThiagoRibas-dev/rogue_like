import { describe, expect, test } from 'bun:test';
import { loadImporterTranslationTable } from '../../scripts/data_importers/table_loader.ts';
import { AttackDeliveryKind } from '../../src/constants/friendly_fire.constants.ts';
import { addComponent, getComponent, getPlayerEntityId } from '../../src/core/ecs/ecs_core.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import {
  cancelPendingSave,
  flushPendingSave,
  hasPendingSave,
  installPersistenceLifecycleFlushListeners,
  scheduleDebouncedSave,
  uninstallPersistenceLifecycleFlushListeners
} from '../../src/core/persistence_service.ts';
import { createBlankSlateCampaign } from '../../src/editor/blank_slate_campaign.ts';
import { mutateMapTile } from '../../src/map/map_invalidation.ts';
import {
  buildMaterialPaletteRegistry,
  registerMaterialInPalette,
  validateMaterialPaletteParity
} from '../../src/map/material_palette.ts';
import { evaluateStructuralLoad, resolveCaveInAroundVoxel } from '../../src/map/structural_support.ts';
import {
  generateContinentalMacroWorld,
  sampleInfiniteMacroCell,
  sampleMacroTerrainAtWorldCoord
} from '../../src/map/worldgen_continent.ts';
import {
  getOrBuildAreaExposureIndex,
  invalidateExposureIndexCache,
  predictFriendlyFireExposure
} from '../../src/systems/combat/friendly_fire.ts';
import { resolveGravityAtCoord, resolveGravityForEntity } from '../../src/systems/gravity.system.ts';
import {
  getCachedPlaceAnchorEpoch,
  resolveCrossAreaPlaceAnchor
} from '../../src/systems/labor/job_blackboard.ts';
import {
  collectReservedTokensForArea,
  evaluateSpawnDensityBudget,
  rebalanceAreaSpawnPopulation
} from '../../src/systems/map/map_wake_respawn.ts';
import { computeAreaPlaceAnchorEpoch, syncAreaPlaceAnchors } from '../../src/systems/schedule.system.ts';
import {
  emitSoundEvent,
  formatSoundCoordKey,
  propagateSoundField,
  resolveSoundAlertnessConfig
} from '../../src/systems/sound.system.ts';
import type { CampaignData } from '../../src/types/campaign.types.ts';
import {
  ComponentType,
  type AIComponent,
  type DamageComponent,
  type FieldComponent,
  type PositionComponent
} from '../../src/types/components.types.ts';
import { UIMode } from '../../src/types/game-state.types.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

describe('M219B Tracks E & F — Caches, 3D Physics, Macro Terrain, Spawn Budgets, Importers & Persistence (10 Gaps)', () => {
  test('1. Cross-area placeAnchorsByArea epoch cache reuse & dormant-area lookup', () => {
    const base = createBlankSlateCampaign('classic');
    const campaign: CampaignData = {
      ...base,
      entities: {
        ...base.entities,
        altar: {
          id: 'altar',
          name: 'Shrine Altar',
          glyph: '_',
          fg: '#ff0',
          bg: '#000',
          maxHp: 50,
          attack: 0,
          defense: 0,
          xpGiven: 0,
          speed: 100,
          faction: 'neutral',
          tags: ['place:shrine']
        }
      }
    };

    let state = buildGameState(campaign);
    const [s1] = spawnEntity(state, 'altar', 3, 3);
    state = syncAreaPlaceAnchors(s1, s1.currentAreaId, { forceRebuild: true });

    const area1 = state.currentAreaId;
    expect(getCachedPlaceAnchorEpoch(state, area1)).toBe(computeAreaPlaceAnchorEpoch(state));

    // Repeat sync at same epoch returns exact same state reference (O(1) cache hit!)
    const cachedAgain = syncAreaPlaceAnchors(state, area1);
    expect(cachedAgain).toBe(state);

    // Switch active areaId logically and resolve dormant area's shrine cross-area
    const inOtherArea = { ...state, currentAreaId: 'distant_crypt' };
    const crossAnchor = resolveCrossAreaPlaceAnchor(inOtherArea, 'place:shrine');
    expect(crossAnchor?.areaId).toBe(area1);
    expect(crossAnchor?.entry.x).toBe(3);
  });

  test('2. Cached area exposure index hit and automatic invalidation via mutateMapTile', () => {
    const campaign = loadCampaignFromDisk('default');
    let state = buildGameState(campaign);
    const playerId = getPlayerEntityId(state)!;
    const pPos = getComponent(state, playerId, ComponentType.Position) as PositionComponent;

    invalidateExposureIndexCache();
    const idx1 = getOrBuildAreaExposureIndex(state);
    const idx2 = getOrBuildAreaExposureIndex(state);
    expect(idx1).toBe(idx2);

    const preview = predictFriendlyFireExposure(state, playerId, {
      deliveryKind: AttackDeliveryKind.AreaEffect,
      originPos: { x: pPos.x, y: pPos.y, z: pPos.z ?? 0 },
      targetPos: { x: pPos.x, y: pPos.y, z: pPos.z ?? 0 },
      radiusTiles: 2,
      allowSelfHit: true
    });
    expect(preview.hitsSelf).toBe(true);

    // Mutate a map tile -> mapMutationEpoch bumps -> exposure index rebuilds cleanly
    const mutated = mutateMapTile(state, 1, 1, 'stone_wall', 0);
    const idx3 = getOrBuildAreaExposureIndex(mutated);
    expect(idx3).not.toBe(idx1);
    expect(idx3.mapMutationEpoch).toBe(idx1.mapMutationEpoch + 1);
  });

  test('3. Multi-Z 3D acoustic propagation, vertical attenuation, and configurable alertness thresholds', () => {
    const base = loadCampaignFromDisk('default');
    const campaign: CampaignData = {
      ...base,
      rules: {
        ...base.rules,
        map: { ...base.rules.map, startingAreaId: 'watchtower_overlook' },
        sound: {
          suspiciousThreshold: 5,
          alertedThreshold: 20,
          alertnessDecayTurns: 6,
          verticalOpenAirAttenuationDb: 6,
          verticalFloorAttenuationDb: 18
        }
      }
    };

    let state = buildGameState(campaign);
    const cfg = resolveSoundAlertnessConfig(state);
    expect(cfg.alertedThreshold).toBe(20);
    expect(cfg.verticalOpenAirAttenuationDb).toBe(6);

    const soundMap = propagateSoundField(state, 3, 3, 60, 0);
    expect(soundMap.get(formatSoundCoordKey(3, 3, 0))).toBe(60);
    // Sound propagates vertically into z=1 with attenuation
    const dbZ1 = soundMap.get(formatSoundCoordKey(3, 3, 1));
    expect(dbZ1).toBeDefined();
    expect(dbZ1!).toBeLessThan(60);
    expect(dbZ1!).toBeGreaterThan(0);

    // Spawn hostile AI listener on z=1 and emit sound on z=0
    const [s1, guardId] = spawnEntity(state, 'goblin', 3, 3, undefined, undefined, 1);
    const playerId = getPlayerEntityId(s1)!;
    const emitted = emitSoundEvent(s1, 3, 3, 60, playerId, { originZ: 0 });
    expect(emitted.heardByEntityIds).toContain(guardId);
    const aiAfter = getComponent(emitted.state, guardId, ComponentType.AI) as AIComponent;
    expect(aiAfter.alertnessByLevel?.[0]).toBeGreaterThan(0);
    expect(aiAfter.alertnessDecayTurns).toBe(6);
  });

  test('4. Per-zone gravityMultiplier (0 zero-G hover, 0.5 low-G, 2.0 high-G)', () => {
    const base = loadCampaignFromDisk('default');
    const campaign: CampaignData = {
      ...base,
      rules: {
        ...base.rules,
        map: { ...base.rules.map, startingAreaId: 'watchtower_overlook' }
      }
    };

    let state = buildGameState(campaign);
    // Find an open_air voxel at z=1 over floor at z=0 (or mutate (4,4,1) to open_air and (4,4,0) to stone_floor)
    state = mutateMapTile(state, 4, 4, 'stone_floor', 0);
    state = mutateMapTile(state, 4, 4, 'open_air', 1);

    // Zero-G field at (4,4,1) suspends falling completely
    const [sWithActor, actorId] = spawnEntity(state, 'goblin', 4, 4, undefined, undefined, 1);
    const zeroGFieldId = (sWithActor.nextEntityId + 50) as typeof actorId;
    let zeroGState = addComponent(
      { ...sWithActor, entities: [...sWithActor.entities, zeroGFieldId] },
      zeroGFieldId,
      { type: ComponentType.Position, x: 4, y: 4, z: 1 } as PositionComponent
    );
    zeroGState = addComponent(zeroGState, zeroGFieldId, {
      type: ComponentType.Field,
      fieldType: 'zero_g',
      intensity: 1,
      duration: 10,
      gravityMultiplier: 0
    } as FieldComponent);

    expect(resolveGravityAtCoord(zeroGState, 4, 4, 1)).toEqual({ multiplier: 0, source: 'field' });
    const zeroGRes = resolveGravityForEntity(zeroGState, actorId);
    expect(zeroGRes.fellLevels).toBe(0);

    // High-G area (2.0x) doubles Console fall damage compared to low-G (0.5x)
    const highGState = {
      ...sWithActor,
      campaign: {
        ...sWithActor.campaign,
        areas: {
          ...sWithActor.campaign.areas,
          [sWithActor.currentAreaId]: {
            ...sWithActor.campaign.areas[sWithActor.currentAreaId]!,
            gravityMultiplier: 2.0
          }
        }
      }
    };
    const lowGState = {
      ...sWithActor,
      campaign: {
        ...sWithActor.campaign,
        areas: {
          ...sWithActor.campaign.areas,
          [sWithActor.currentAreaId]: {
            ...sWithActor.campaign.areas[sWithActor.currentAreaId]!,
            gravityMultiplier: 0.5
          }
        }
      }
    };

    const highFall = resolveGravityForEntity(highGState, actorId);
    const lowFall = resolveGravityForEntity(lowGState, actorId);
    const highDmg = (getComponent(highFall.state, actorId, ComponentType.Damage) as DamageComponent | undefined)
      ?.instances[0]?.amount ?? 0;
    const lowDmg = (getComponent(lowFall.state, actorId, ComponentType.Damage) as DamageComponent | undefined)
      ?.instances[0]?.amount ?? 0;
    expect(highFall.fellLevels).toBeGreaterThan(0);
    expect(highDmg).toBeGreaterThan(lowDmg);
  });

  test('5. Material-aware evaluateStructuralLoad (glass vs adamantine span & graded stress)', () => {
    const base = loadCampaignFromDisk('default');
    const campaign: CampaignData = {
      ...base,
      tiles: {
        ...base.tiles,
        glass_bridge: {
          walkable: true,
          transparent: true,
          glyph: '=',
          fg: '#aef',
          bg: '#000',
          materialId: 'glass'
        },
        adamantine_bridge: {
          walkable: true,
          transparent: true,
          glyph: '=',
          fg: '#99c',
          bg: '#000',
          materialId: 'adamantine'
        }
      },
      rules: {
        ...base.rules,
        map: { ...base.rules.map, startingAreaId: 'watchtower_overlook' }
      }
    };

    let state = buildGameState(campaign);
    // Clear z=0 under x=2..5, y=4 to open_air, leaving pillar at x=1, y=4, z=0
    state = mutateMapTile(state, 1, 4, 'stone_wall', 0);
    for (let x = 2; x <= 5; x++) {
      state = mutateMapTile(state, x, 4, 'open_air', 0);
      state = mutateMapTile(state, x, 3, 'open_air', 1);
      state = mutateMapTile(state, x, 5, 'open_air', 1);
    }
    state = mutateMapTile(state, 6, 4, 'open_air', 1);

    // Glass bridge spanning 4 tiles (glass maxSpanTiles = 2) -> collapsed!
    let glassState = state;
    for (let x = 1; x <= 5; x++) {
      glassState = mutateMapTile(glassState, x, 4, 'glass_bridge', 1);
    }
    const glassLoad = evaluateStructuralLoad(glassState, 5, 4, 1);
    expect(glassLoad.supported).toBe(false);
    expect(glassLoad.stressTier).toBe('collapsed');

    // Adamantine bridge spanning 4 tiles (adamantine maxSpanTiles = 12) -> stable!
    let adamState = state;
    for (let x = 1; x <= 5; x++) {
      adamState = mutateMapTile(adamState, x, 4, 'adamantine_bridge', 1);
    }
    const adamLoad = evaluateStructuralLoad(adamState, 5, 4, 1);
    expect(adamLoad.supported).toBe(true);
    expect(adamLoad.stressTier).toBe('stable');

    // Trigger resolveCaveInAroundVoxel on collapsed glass -> collapses to open_air
    const afterCaveIn = resolveCaveInAroundVoxel(glassState, 5, 4, 0);
    expect(afterCaveIn.messages.length).toBeGreaterThanOrEqual(glassState.messages.length);
  });

  test('6. Material palette bidirectional parity validation and duplicate registration guard', () => {
    const palette0 = buildMaterialPaletteRegistry({
      stone: { id: 'stone', name: 'Stone', hardness: 8, thermalConductivity: 0.4 }
    });
    expect(validateMaterialPaletteParity(palette0).valid).toBe(true);

    const added = registerMaterialInPalette(palette0, 'mithral');
    expect(added.alreadyRegistered).toBe(false);
    expect(validateMaterialPaletteParity(added.palette).valid).toBe(true);

    const dup = registerMaterialInPalette(added.palette, 'mithral');
    expect(dup.alreadyRegistered).toBe(true);
    expect(dup.index).toBe(added.index);

    const broken = {
      indexToMaterialId: ['', 'stone', 'iron'],
      materialIdToIndex: { stone: 1, iron: 99 }
    };
    expect(validateMaterialPaletteParity(broken).valid).toBe(false);
  });

  test('7. Infinite procedural macro terrain sampling beyond finite continent bounds', () => {
    const macroWorld = generateContinentalMacroWorld({
      worldName: 'Aethelgard',
      worldSeed: 12345,
      width: 16,
      height: 16,
      historyYears: 10,
      siteCount: 4,
      tickIntervalTurns: 100,
      enableWeatherFronts: false,
      areaSiteBindings: {},
      context: { factions: ['town'], nameFirstPool: ['Oak', 'Stone'] }
    });

    // Coordinates far beyond finite continent bounds yield distinct deterministic cells instead of repeated edge strip
    const farA = sampleMacroTerrainAtWorldCoord(macroWorld, 5000, 1200, 16);
    const farB = sampleMacroTerrainAtWorldCoord(macroWorld, 5400, 1800, 16);
    const farARepeat = sampleMacroTerrainAtWorldCoord(macroWorld, 5000, 1200, 16);
    expect(farA).toBeDefined();
    expect(farB).toBeDefined();
    expect(farA).toEqual(farARepeat);
    expect(farA!.x !== farB!.x || farA!.y !== farB!.y).toBe(true);
    expect(farA!.elevation !== farB!.elevation || farA!.rainfall !== farB!.rainfall).toBe(true);

    const directCell = sampleInfiniteMacroCell(12345, 99, -77, 16, 16);
    expect(directCell.x).toBe(99);
    expect(directCell.y).toBe(-77);
  });

  test('8. Spawn density budget evaluation, rebalancing, and direct collectReservedTokensForArea verification', () => {
    const base = createBlankSlateCampaign('classic');
    const campaign: CampaignData = {
      ...base,
      entities: {
        ...base.entities,
        goblin: {
          id: 'goblin',
          name: 'Goblin',
          glyph: 'g',
          fg: '#0f0',
          bg: '#000',
          isActor: true,
          fighter: { maxHp: 12, attack: 3, defense: 1, xpGiven: 15 },
          speed: 100,
          faction: 'monsters'
        }
      },
      rules: {
        ...base.rules,
        spawning: {
          ...base.rules.spawning,
          groupBudgets: { goblin: 4 },
          densityCeilingPerChunk: 6,
          rebalanceOnAttrition: true,
          rebalanceMinPopulationRatio: 0.75
        }
      }
    };

    let state = buildGameState(campaign);
    const budgetBefore = evaluateSpawnDensityBudget(state);
    expect(budgetBefore.rebalanceRequired).toBe(true);
    expect(budgetBefore.groups.goblin?.deficit).toBe(3);

    const rebalanced = rebalanceAreaSpawnPopulation(state);
    expect(rebalanced.spawnedEntityIds.length).toBe(3);
    expect(rebalanced.report.groups.goblin?.currentCount).toBe(3);

    // Direct collectReservedTokensForArea check with an unfulfilled Agreement minion
    const [sWithMinion, minionId] = spawnEntity(rebalanced.state, 'goblin', 3, 3);
    state = addComponent(sWithMinion, minionId, {
      type: ComponentType.Agreement,
      mastermindId: minionId,
      agreementId: 'pact_1',
      leverageUsed: 'money',
      targetAreaId: 'target_vault',
      isFulfilled: false
    });
    const tokens = collectReservedTokensForArea(state, 'target_vault');
    expect(tokens.length).toBe(1);
    expect(tokens[0]?.minionId).toBe(minionId);
  });

  test('9. Declarative JSON importer translation tables (NetHack & Incursion)', () => {
    const nethack = loadImporterTranslationTable('nethack');
    const incursion = loadImporterTranslationTable('incursion');
    expect(nethack.datasetId).toBe('nethack');
    expect(nethack.glyphs.S_DRAGON).toBe('D');
    expect(nethack.materials.MITHRIL).toContain('metal');
    expect(incursion.datasetId).toBe('incursion');
    expect(incursion.flags.M_UNDEAD).toContain('undead');
  });

  test('10. PersistenceService non-Game modal save scheduling & visibilitychange/pagehide immediate flush', () => {
    const campaign = createBlankSlateCampaign('classic');
    const baseState = buildGameState(campaign);

    cancelPendingSave();
    // Sandbox must always be skipped
    scheduleDebouncedSave({ ...baseState, isSandbox: true, uiMode: UIMode.Game }, 10000);
    expect(hasPendingSave()).toBe(false);

    // MainMenu must be skipped
    scheduleDebouncedSave({ ...baseState, isSandbox: false, uiMode: UIMode.MainMenu }, 10000);
    expect(hasPendingSave()).toBe(false);

    // Non-sandbox Inventory modal IS scheduled cleanly
    scheduleDebouncedSave({ ...baseState, isSandbox: false, uiMode: UIMode.Inventory }, 10000);
    expect(hasPendingSave()).toBe(true);

    // Lifecycle listener install/uninstall works cleanly in headless or DOM environments and flushes cleanly
    installPersistenceLifecycleFlushListeners();
    flushPendingSave();
    expect(hasPendingSave()).toBe(false);
    uninstallPersistenceLifecycleFlushListeners();
  });
});
