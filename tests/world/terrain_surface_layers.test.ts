import { describe, expect, test } from 'bun:test';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { setTileIdAt } from '../../src/map/map_accessor.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getActiveRuleset } from '../../src/rulesets/registry.ts';
import { processMoveIntent } from '../../src/systems/movement.system.ts';
import { ComponentType, type PositionComponent } from '../../src/types/components.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function setupSandstormArenaCampaign() {
  const campaign = loadCampaignFromDisk('dnd35e-crypt', { deepClone: true });
  campaign.manifest = { ...campaign.manifest, id: 'm219-terrain-surface-layers' };
  campaign.tiles = {
    ...campaign.tiles,
    sand_deep: {
      id: 'sand_deep',
      name: 'Deep Sand',
      walkable: true,
      transparent: true,
      glyph: ':',
      fg: '#e0c078',
      bg: '#000000',
      surfaceLayer: { material: 'sand', depthInches: 3 }
    },
    ash_trace: {
      id: 'ash_trace',
      name: 'Ash Dusting',
      walkable: true,
      transparent: true,
      glyph: '.',
      fg: '#999999',
      bg: '#000000',
      surfaceLayer: { material: 'ash', depthInches: 0.5 }
    },
    loose_earth_thick: {
      id: 'loose_earth_thick',
      name: 'Loose Earth',
      walkable: true,
      transparent: true,
      glyph: '~',
      fg: '#8a623c',
      bg: '#000000',
      surfaceLayer: { material: 'loose_earth', depthInches: 6 }
    }
  };

  if (campaign.systemContent) {
    const sys = campaign.systemContent as unknown as {
      feats: Record<string, Record<string, unknown>>;
    };
    sys.feats = {
      ...sys.feats,
      sand_camo_test: {
        id: 'sand_camo_test',
        name: 'Sand Camouflage (Test)',
        featCategory: 'general',
        prerequisites: [],
        effectBundle: {
          bundleId: 'sand_camo_test_bundle',
          category: 'feat',
          grantedTags: ['trait:sand_camouflaged'],
          grantedFeats: [],
          virtualFeatGrants: [],
          classSkillsAdded: [],
          immunities: [],
          vulnerabilities: [],
          activatedAbilities: [],
          modifiers: [
            {
              id: 'sand_camo_hide',
              target: 'skill:hide',
              type: 'untyped',
              value: 4,
              condition: { selfTagsAny: ['surface:sand:min_1in', 'surface:loose_earth:min_1in'] }
            }
          ]
        }
      }
    };
  }

  return campaign;
}

describe('Milestone 219 Track C4: Terrain Surface-Layer Tags', () => {
  test('sand, ash, and loose-earth tiles project condition-able selfTags at authored minimum depth', () => {
    const campaign = setupSandstormArenaCampaign();
    const arena = buildOpenArenaState(campaign, { playerX: 5, playerY: 5 });
    let state = arena.state;
    const playerId = arena.playerId;

    // Grant Sand Camouflage feat via real entity data update
    const dndData = getDnD35EntityData(state, playerId);
    state = setDnD35EntityData(state, playerId, {
      ...dndData,
      feats: [...dndData.feats, 'sand_camo_test']
    });

    // Paint adjacent tiles: (6,5) deep sand (3in), (7,5) trace ash (0.5in), (8,5) loose earth (6in)
    state = {
      ...state,
      map: setTileIdAt(state.map, 6, 5, 'sand_deep')
    };
    state = {
      ...state,
      map: setTileIdAt(state.map, 7, 5, 'ash_trace')
    };
    state = {
      ...state,
      map: setTileIdAt(state.map, 8, 5, 'loose_earth_thick')
    };

    // Baseline on bare stone floor (5,5): no surface tags, conditional Hide bonus inactive
    const baseDag = evaluateDnD35eEntityDAG(state, playerId)!;
    expect(baseDag.selfTags).not.toContain('surface:sand');
    expect(baseDag.selfTags).not.toContain('surface:sand:min_1in');
    const baseHide = baseDag.resolvedSkills['hide']?.totalBonus ?? 0;

    // Step onto deep sand (6,5) via real processMoveIntent
    const step1 = processMoveIntent(state, { type: IntentType.Move, entityId: playerId, dx: 1, dy: 0 });
    expect(step1.success).toBe(true);
    state = step1.state;

    const ruleset = getActiveRuleset(state);
    const sandTags = ruleset.resolveActorEffectiveTags?.(state, playerId) ?? [];
    expect(sandTags).toContain('surface:sand');
    expect(sandTags).toContain('surface_depth_in:3');
    expect(sandTags).toContain('surface_depth_at_least:1in');
    expect(sandTags).toContain('surface:sand:min_1in');
    expect(sandTags).toContain('surface:sand:min_3in');
    expect(sandTags).not.toContain('surface:sand:min_6in');

    const sandDag = evaluateDnD35eEntityDAG(state, playerId)!;
    expect(sandDag.resolvedSkills['hide']?.totalBonus ?? 0).toBe(baseHide + 4);
    expect(ruleset.projectActorSemanticTags?.(state, playerId)).toContain('surface:sand:min_1in');

    // Step onto trace ash (7,5, 0.5 in): projects surface:ash but NOT min_1in
    const step2 = processMoveIntent(state, { type: IntentType.Move, entityId: playerId, dx: 1, dy: 0 });
    expect(step2.success).toBe(true);
    state = step2.state;

    const ashDag = evaluateDnD35eEntityDAG(state, playerId)!;
    expect(ashDag.selfTags).toContain('surface:ash');
    expect(ashDag.selfTags).not.toContain('surface:ash:min_1in');
    expect(ashDag.selfTags).not.toContain('surface_depth_at_least:1in');
    expect(ashDag.resolvedSkills['hide']?.totalBonus ?? 0).toBe(baseHide);

    // Step onto thick loose earth (8,5, 6 in): projects surface:loose_earth:min_6in and activates bonus
    const step3 = processMoveIntent(state, { type: IntentType.Move, entityId: playerId, dx: 1, dy: 0 });
    expect(step3.success).toBe(true);
    state = step3.state;

    const earthDag = evaluateDnD35eEntityDAG(state, playerId)!;
    expect(earthDag.selfTags).toContain('surface:loose_earth');
    expect(earthDag.selfTags).toContain('surface:loose_earth:min_1in');
    expect(earthDag.selfTags).toContain('surface:loose_earth:min_6in');
    expect(earthDag.resolvedSkills['hide']?.totalBonus ?? 0).toBe(baseHide + 4);

    // Moving airborne (z = 1) above loose earth suppresses ground surface-layer tags
    const pos = getComponent(state, playerId, ComponentType.Position) as PositionComponent;
    state = addComponent(state, playerId, { ...pos, z: 1 });
    const airborneDag = evaluateDnD35eEntityDAG(state, playerId)!;
    expect(airborneDag.selfTags).not.toContain('surface:loose_earth');
    expect(airborneDag.resolvedSkills['hide']?.totalBonus ?? 0).toBe(baseHide);
  });

  test('classic ruleset projects Tier 1 Console surface-layer tags without Cartridge coupling', () => {
    const campaign = loadCampaignFromDisk('default', { deepClone: true });
    campaign.tiles = {
      ...campaign.tiles,
      dust_floor: {
        id: 'dust_floor',
        name: 'Dusty Floor',
        walkable: true,
        transparent: true,
        glyph: '.',
        fg: '#bbbbbb',
        bg: '#000000',
        surfaceLayer: { material: 'dust', depthInches: 2 }
      }
    };
    const arena = buildOpenArenaState(campaign, { playerX: 3, playerY: 3 });
    let state = arena.state;
    state = { ...state, map: setTileIdAt(state.map, 4, 3, 'dust_floor') };
    const step = processMoveIntent(state, { type: IntentType.Move, entityId: arena.playerId, dx: 1, dy: 0 });
    expect(step.success).toBe(true);
    state = step.state;

    const ruleset = getActiveRuleset(state);
    const tags = ruleset.resolveActorEffectiveTags?.(state, arena.playerId) ?? [];
    expect(tags).toContain('surface:dust');
    expect(tags).toContain('surface:dust:min_1in');
    expect(tags).toContain('surface_depth_at_least:1in');
  });
});
