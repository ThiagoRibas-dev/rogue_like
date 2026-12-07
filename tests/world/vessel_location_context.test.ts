import { describe, expect, test } from 'bun:test';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getActiveRuleset } from '../../src/rulesets/registry.ts';
import { processChangeAreaIntent } from '../../src/systems/map.system.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function setupVesselCampaign() {
  const campaign = loadCampaignFromDisk('dnd35e-crypt', { deepClone: true });
  campaign.manifest = { ...campaign.manifest, id: 'm219-vessel-location-context' };
  const startId = campaign.rules.map.startingAreaId;
  const startArea = campaign.areas[startId]!;

  campaign.areas = {
    ...campaign.areas,
    [startId]: {
      ...startArea,
      environmentType: 'outdoors',
      vesselContext: {
        aboardVessel: true,
        vesselType: 'galley',
        vesselId: 'sea_sprite'
      }
    },
    harbor_dock_test: {
      ...startArea,
      id: 'harbor_dock_test',
      name: 'Harbor Stone Quay',
      generatorType: 'static',
      environmentType: 'outdoors',
      vesselContext: {
        aboardVessel: false
      },
      staticMap: {
        layout: [
          '########',
          '#......#',
          '#......#',
          '#......#',
          '########'
        ],
        legend: {
          '#': Object.keys(campaign.tiles).find((id) => !campaign.tiles[id]!.walkable) ?? 'stone_wall',
          '.': Object.keys(campaign.tiles).find((id) => campaign.tiles[id]!.walkable) ?? 'stone_floor'
        }
      }
    }
  };

  if (campaign.systemContent) {
    const sys = campaign.systemContent as unknown as {
      feats: Record<string, Record<string, unknown>>;
    };
    sys.feats = {
      ...sys.feats,
      sea_legs_test: {
        id: 'sea_legs_test',
        name: 'Sea Legs (Test)',
        featCategory: 'general',
        prerequisites: [],
        effectBundle: {
          bundleId: 'sea_legs_test_bundle',
          category: 'feat',
          grantedTags: [],
          grantedFeats: [],
          virtualFeatGrants: [],
          classSkillsAdded: [],
          immunities: [],
          vulnerabilities: [],
          activatedAbilities: [],
          modifiers: [
            {
              id: 'sea_legs_balance',
              target: 'skill:balance',
              type: 'untyped',
              value: 2,
              condition: { selfTagsAll: ['context:aboard_vessel'] }
            },
            {
              id: 'sea_legs_tumble',
              target: 'skill:tumble',
              type: 'untyped',
              value: 2,
              condition: { selfTagsAll: ['context:aboard_vessel'] }
            },
            {
              id: 'sea_legs_init',
              target: 'initiative',
              type: 'untyped',
              value: 1,
              condition: { selfTagsAll: ['context:aboard_vessel'] }
            }
          ]
        }
      }
    };
  }

  return campaign;
}

describe('Milestone 219 Track C4: Vessel Location Context Tags', () => {
  test('aboard-vessel area projects condition-able selfTags and deactivates cleanly upon disembarking', () => {
    const campaign = setupVesselCampaign();
    const arena = buildOpenArenaState(campaign, { playerX: 4, playerY: 4 });
    let state = arena.state;
    const playerId = arena.playerId;

    const dndData = getDnD35EntityData(state, playerId);
    state = setDnD35EntityData(state, playerId, {
      ...dndData,
      feats: [...dndData.feats, 'sea_legs_test']
    });

    const ruleset = getActiveRuleset(state);
    const shipTags = ruleset.resolveActorEffectiveTags?.(state, playerId) ?? [];
    expect(shipTags).toContain('context:aboard_vessel');
    expect(shipTags).toContain('vessel_type:galley');
    expect(shipTags).toContain('vessel:sea_sprite');
    expect(ruleset.projectActorSemanticTags?.(state, playerId)).toContain('context:aboard_vessel');

    const aboardDag = evaluateDnD35eEntityDAG(state, playerId)!;
    const aboardBalance = aboardDag.resolvedSkills['balance']?.totalBonus ?? 0;
    const aboardTumble = aboardDag.resolvedSkills['tumble']?.totalBonus ?? 0;
    const aboardInit = aboardDag.dagResult.initiative;

    // Disembark to harbor_dock_test (aboardVessel: false) via real ChangeArea pipeline
    const moved = processChangeAreaIntent(state, {
      type: IntentType.ChangeArea,
      entityId: playerId,
      targetAreaId: 'harbor_dock_test',
      targetX: 2,
      targetY: 2
    });
    expect(moved.success).toBe(true);
    state = moved.state;

    const dockTags = ruleset.resolveActorEffectiveTags?.(state, playerId) ?? [];
    expect(dockTags).not.toContain('context:aboard_vessel');
    expect(dockTags).not.toContain('vessel_type:galley');

    const dockDag = evaluateDnD35eEntityDAG(state, playerId)!;
    expect(dockDag.resolvedSkills['balance']?.totalBonus ?? 0).toBe(aboardBalance - 2);
    expect(dockDag.resolvedSkills['tumble']?.totalBonus ?? 0).toBe(aboardTumble - 2);
    expect(dockDag.dagResult.initiative).toBe(aboardInit - 1);
  });

  test('classic ruleset projects Console vessel context tags', () => {
    const campaign = loadCampaignFromDisk('default', { deepClone: true });
    const startId = campaign.rules.map.startingAreaId;
    campaign.areas[startId] = {
      ...campaign.areas[startId]!,
      vesselContext: { aboardVessel: true, vesselType: 'ship' }
    };
    const arena = buildOpenArenaState(campaign);
    const ruleset = getActiveRuleset(arena.state);
    const tags = ruleset.resolveActorEffectiveTags?.(arena.state, arena.playerId) ?? [];
    expect(tags).toContain('context:aboard_vessel');
    expect(tags).toContain('vessel_type:ship');
  });
});
