import { describe, expect, test } from 'bun:test';
import { getAllRulesets, getRuleset, getActiveRuleset } from '../../src/rulesets/registry.ts';
import { getEffectiveStats } from '../../src/utils/stats.ts';
import { processMeleeAttackIntent } from '../../src/systems/combat.system.ts';
import { processDamageSystem } from '../../src/systems/damage.system.ts';
import { grantXp } from '../../src/systems/death.system.ts';
import { ComponentType } from '../../src/types/components.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { getComponent, addComponent, createEntity, queryEntities, removeComponent } from '../../src/core/ecs/ecs_core.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { loadCampaignFromDisk, buildGameState } from '../_helpers/fixtures.ts';
import { VIEW_GROUPS } from '../../src/rendering/editor/editor_config.ts';

describe('Pluggable Ruleset Cartridge Registry & Classic Delegation', () => {
  test('registers both classic and dnd35e cartridges', () => {
    const all = getAllRulesets();
    const ids = all.map((r) => r.metadata.id);
    expect(ids).toContain('classic');
    expect(ids).toContain('dnd35e');

    expect(getRuleset('classic').metadata.id).toBe('classic');
    expect(getRuleset('dnd35e').metadata.id).toBe('dnd35e');
    expect(getRuleset(undefined).metadata.id).toBe('classic');
  });

  test('resolves active ruleset from campaign.manifest.rulesetId and projects HUD vitals', () => {
    const campaign = loadCampaignFromDisk('default');
    const state = buildGameState(campaign);
    const playerId = state.entities.find((id) => getComponent(state, id, ComponentType.Player) !== undefined)!;
    expect(playerId).toBeDefined();

    const active = getActiveRuleset(state);
    expect(active.metadata.id).toBe('classic');

    const classicVitals = active.projectHudVitals(state, playerId);
    expect(classicVitals).not.toBeNull();
    expect(classicVitals!.primaryStat.label).toBe('ATK');
    expect(classicVitals!.secondaryStat.label).toBe('DEF');

    const dndState = {
      ...state,
      campaign: {
        ...state.campaign,
        manifest: {
          ...state.campaign.manifest,
          rulesetId: 'dnd35e' as const
        }
      }
    };
    const dndActive = getActiveRuleset(dndState);
    expect(dndActive.metadata.id).toBe('dnd35e');

    const dndVitals = dndActive.projectHudVitals(dndState, playerId);
    expect(dndVitals).not.toBeNull();
    expect(dndVitals!.primaryStat.label).toBe('BAB');
    expect(dndVitals!.secondaryStat.label).toBe('AC');
  });

  test('delegates getEffectiveStats, processMeleeAttackIntent, processDamageSystem, and grantXp through classic cartridge', () => {
    const campaign = loadCampaignFromDisk('default');
    let state = buildGameState(campaign);
    const playerId = state.entities.find((id) => getComponent(state, id, ComponentType.Player) !== undefined)!;
    const playerPos = getComponent(state, playerId, ComponentType.Position)!;

    const stats = getEffectiveStats(state, playerId);
    expect(stats.maxHp).toBeGreaterThan(0);
    expect(stats.attack).toBeGreaterThan(0);

    // Spawn an enemy next to the player and resolve a melee attack + damage + XP
    const [withGoblin, goblinId] = spawnEntity(state, 'goblin', playerPos.x + 1, playerPos.y);
    state = withGoblin;

    const initialGoblinHp = getComponent(state, goblinId, ComponentType.Fighter)!.hp;
    const attackResult = processMeleeAttackIntent(state, {
      type: IntentType.MeleeAttack,
      entityId: playerId,
      defenderId: goblinId
    });
    expect(attackResult.success).toBe(true);
    state = processDamageSystem(attackResult.state);

    const afterGoblinHp = getComponent(state, goblinId, ComponentType.Fighter)!.hp;
    expect(afterGoblinHp).toBeLessThan(initialGoblinHp);

    const beforeXp = getComponent(state, playerId, ComponentType.Fighter)!.xp;
    state = grantXp(state, playerId, 25);
    const afterXp = getComponent(state, playerId, ComponentType.Fighter)!.xp;
    expect(afterXp).toBe(beforeXp + 25);
  });
});


describe('Universal RulesetContract Property & Edge-Case Invariants', () => {
  test('all registered ruleset cartridges obey HUD vitals clamping, stat purity, and lethal damage invariants', () => {
    const rulesets = getAllRulesets();
    expect(rulesets.length).toBeGreaterThanOrEqual(2);

    const baseCampaign = loadCampaignFromDisk('default');

    for (const ruleset of rulesets) {
      const campaignForRuleset = {
        ...baseCampaign,
        manifest: {
          ...baseCampaign.manifest,
          rulesetId: ruleset.id
        }
      };
      const state = buildGameState(campaignForRuleset);
      const playerId = queryEntities(state, [ComponentType.Player])[0]!;

      // 1. projectHudVitals clamping under normal, zero maxHp, negative hp, and missing FighterComponent states
      const normalVitals = ruleset.projectHudVitals(state, playerId);
      expect(normalVitals).not.toBeNull();
      expect(normalVitals!.hpPercent).toBeGreaterThanOrEqual(0);
      expect(normalVitals!.hpPercent).toBeLessThanOrEqual(100);
      expect(Number.isFinite(normalVitals!.hpPercent)).toBe(true);
      expect(normalVitals!.primaryStat.label.length).toBeGreaterThan(0);
      expect(normalVitals!.secondaryStat.label.length).toBeGreaterThan(0);

      const fighter = getComponent(state, playerId, ComponentType.Fighter)!;
      const zeroMaxHpState = addComponent(state, playerId, { ...fighter, hp: 0, maxHp: 0 });
      const zeroVitals = ruleset.projectHudVitals(zeroMaxHpState, playerId);
      expect(zeroVitals).not.toBeNull();
      expect(Number.isNaN(zeroVitals!.hpPercent)).toBe(false);
      expect(zeroVitals!.hpPercent).toBeGreaterThanOrEqual(0);
      expect(zeroVitals!.hpPercent).toBeLessThanOrEqual(100);

      const negHpState = addComponent(state, playerId, { ...fighter, hp: -50, maxHp: 20 });
      const negVitals = ruleset.projectHudVitals(negHpState, playerId);
      expect(negVitals).not.toBeNull();
      expect(negVitals!.hpPercent).toBe(0);

      const noFighterState = removeComponent(state, playerId, ComponentType.Fighter);
      const emptyVitals = ruleset.projectHudVitals(noFighterState, playerId);
      expect(emptyVitals).toBeNull();

      // 2. getEffectiveActorStats on a bare entity with zero components returns finite numbers
      const [withBareEntity, bareId] = createEntity(state);
      const bareStats = ruleset.getEffectiveActorStats(withBareEntity, bareId);
      expect(Number.isFinite(bareStats.attack)).toBe(true);
      expect(Number.isFinite(bareStats.defense)).toBe(true);
      expect(Number.isFinite(bareStats.maxHp)).toBe(true);
      expect(Number.isFinite(bareStats.speed)).toBe(true);

      // 3. processDamage handles lethal damage cleanly
      const lethalDamageState = addComponent(state, playerId, {
        type: ComponentType.Damage,
        instances: [{ amount: 9999, sourceEntityId: bareId, tags: ['physical'] }]
      });
      const afterLethal = ruleset.processDamage(lethalDamageState);
      const fighterAfterLethal = getComponent(afterLethal, playerId, ComponentType.Fighter);
      if (fighterAfterLethal !== undefined) {
        expect(fighterAfterLethal.hp).toBeLessThanOrEqual(0);
      }

      // 4. Editor view groups are non-empty and well-formed
      const groups = ruleset.getEditorViewGroups(VIEW_GROUPS);
      expect(groups.length).toBeGreaterThan(0);
    }
  });
});
