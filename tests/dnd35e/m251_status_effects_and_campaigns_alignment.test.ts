/**
 * @file Authentic live-pipeline integration tests for Milestone 251 —
 * Ruleset Status/Effects & All 5 Campaigns Alignment + `isMaterialMetallic` SPOC consolidation:
 * - Declarative `movementSpeedMultiplier` across D&D 3.5e & Classic (`limping`, `snared`, 2x buff,
 *   medium armor + `limping` without double-halving, suspension ward bypass)
 * - Status `conditionFlags` projection into D&D 3.5e `effectiveConditions` (`sleeping` -> `helpless`,
 *   `skipsTurn: true`, AC penalty, `loses_dex_to_ac`)
 * - Status `customStatModifiers` and non-duplicating `statModifiers` fallback bridge
 *   (`divine_blessing`, `divine_wrath`, `haste`, `bless`)
 * - All 5 campaigns loaded via `loadCampaignFromDisk` verifying shadow cleanup, field fixes,
 *   and Classic campaign alignment
 * - Canonical Tier 1 Console `isMaterialMetallic` SPOC consolidation across all 5 D&D 3.5e callers
 * - Negative calibration for `scanCampaignDrift` against an isolated temp fixture
 */

import { describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanCampaignDrift } from '../../scripts/audit-content-parity/campaign_drift.ts';
import { buildSuspendStatusEffectKey } from '../../src/constants/protocol_keys.constants.ts';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { computeClassicEffectiveStats } from '../../src/rulesets/classic/classic_stats.ts';
import { computeActorTacticalLandSpeedFt } from '../../src/rulesets/dnd35e/cartridge/action_budget_hydration.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { evaluateItemAgainstInvariantRule } from '../../src/rulesets/dnd35e/combat/invariant_enforcement.ts';
import { findEquippedRustTargetMetalItem } from '../../src/rulesets/dnd35e/combat/on_hit_rider_strategies.ts';
import { DND35E_COMBAT_EFFECT_TAG } from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { isItemMetalMaterial } from '../../src/rulesets/dnd35e/equipment/item_crafting.ts';
import { resolveEffectiveArmorStats } from '../../src/rulesets/dnd35e/equipment/special_materials.ts';
import { resolveEntitySituationalTagContext } from '../../src/rulesets/dnd35e/semantic_tags_context.ts';
import { getDnD35EntityData, getDnD35ItemDefinition } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { applyStatusEffect } from '../../src/systems/status/status_apply.ts';
import {
  resolveActorConditionSemantics,
  resolveStatusMovementSpeedMultiplier,
  shouldSkipTurn
} from '../../src/systems/status/status_condition_semantics.ts';
import {
  ComponentType,
  toItemInstanceId,
  type EquipmentComponent,
  type StatusEffectsComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { isMaterialMetallic } from '../../src/utils/material_registry.ts';
import { createLiveDnD35eActor } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildDnD35Arena(campaignId: string = 'dnd35e-crypt', seed: number = 251001): GameState {
  initRNG(seed);
  const campaign = loadCampaignFromDisk(campaignId);
  return buildOpenArenaState(campaign, { width: 20, height: 20, playerX: 5, playerY: 5 }).state;
}

function buildClassicArena(campaignId: string = 'default', seed: number = 251002): GameState {
  initRNG(seed);
  const campaign = loadCampaignFromDisk(campaignId);
  return buildOpenArenaState(campaign, { width: 20, height: 20, playerX: 5, playerY: 5 }).state;
}

function spawnLiveFighter(state: GameState): { state: GameState; actorId: EntityId } {
  const { state: next, entityId } = createLiveDnD35eActor(
    state,
    {
      characterName: 'M251 Fighter',
      raceId: 'human',
      classId: 'fighter',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 14, dex: 14, con: 14, int: 10, wis: 12, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [],
      knownSpells: [],
      equipmentMode: 'custom',
      customEquipmentItems: []
    },
    { x: 6, y: 6, factionId: 'player' }
  );
  return { state: next, actorId: entityId };
}

function equipItemInSlot(
  state: GameState,
  actorId: EntityId,
  slotId: string,
  itemComp: { readonly itemId: string; readonly specialMaterial?: string }
): { state: GameState; itemEntityId: EntityId } {
  const [s1, itemEntityId] = createEntity(state);
  const def = getDnD35ItemDefinition(s1.campaign, itemComp.itemId);
  let next = addComponent(s1, itemEntityId, {
    type: ComponentType.Item,
    instanceId: toItemInstanceId(itemEntityId),
    itemId: itemComp.itemId,
    quantity: 1,
    weight: def?.weight ?? 1,
    identified: true,
    ...(itemComp.specialMaterial !== undefined ? { specialMaterial: itemComp.specialMaterial } : {})
  });
  const equip = getComponent(next, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (!equip) {
    throw new Error(`Actor ${actorId} is missing EquipmentComponent.`);
  }
  const hasSlot = equip.slots.some((s) => s.id === slotId);
  const updatedSlots = hasSlot
    ? equip.slots.map((s) => (s.id === slotId ? { ...s, equippedItem: itemEntityId } : s))
    : [...equip.slots, { id: slotId, acceptedTypes: ['armor', 'weapon', 'tool'], equippedItem: itemEntityId }];
  next = addComponent(next, actorId, { ...equip, slots: updatedSlots });
  return { state: next, itemEntityId };
}

describe('Milestone 251 — Ruleset Status/Effects & All 5 Campaigns Alignment', () => {
  describe('1. Declarative movementSpeedMultiplier (D&D 3.5e & Classic)', () => {
    it('halves D&D 3.5e land speed for limping and snared, never double-halving with medium armor', () => {
      let { state, actorId } = spawnLiveFighter(buildDnD35Arena());
      expect(computeActorTacticalLandSpeedFt(state, actorId, 30)).toBe(30);

      // Apply persistent limping (0.5x multiplier)
      const limped = applyStatusEffect(state, actorId, 'limping', 0, undefined, undefined, { isPermanent: true });
      expect(resolveStatusMovementSpeedMultiplier(limped, actorId)).toBe(0.5);
      expect(evaluateDnD35eEntityDAG(limped, actorId)?.dagResult.speed).toBe(50);
      expect(computeActorTacticalLandSpeedFt(limped, actorId, 30)).toBe(15);

      // Equip medium armor (chainmail: 30 ft -> 20 ft base) + limping -> floor((20 * 0.5)/5)*5 = 10 ft
      const withArmor = equipItemInSlot(limped, actorId, 'torso', { itemId: 'chainmail' }).state;
      expect(computeActorTacticalLandSpeedFt(withArmor, actorId, 30)).toBe(10);

      // Apply snared (0.5x multiplier) cleanly on unarmored fighter
      const snared = applyStatusEffect(state, actorId, 'snared', 5);
      expect(resolveStatusMovementSpeedMultiplier(snared, actorId)).toBe(0.5);
      expect(evaluateDnD35eEntityDAG(snared, actorId)?.dagResult.speed).toBe(50);
      expect(computeActorTacticalLandSpeedFt(snared, actorId, 30)).toBe(15);
    });

    it('supports 2x declarative movementSpeedMultiplier in D&D 3.5e and Classic, and honors suspension', () => {
      // D&D 3.5e 2x speed buff
      const dndBase = buildDnD35Arena();
      const dndWithDouble: GameState = {
        ...dndBase,
        campaign: {
          ...dndBase.campaign,
          status: {
            ...dndBase.campaign.status,
            sprint_surge: {
              id: 'sprint_surge',
              name: 'Sprint Surge',
              description: 'Doubles land speed.',
              color: '#38bdf8',
              detrimental: false,
              movementSpeedMultiplier: 2
            }
          }
        }
      };
      const { state: sDnd, actorId } = spawnLiveFighter(dndWithDouble);
      const doubledDnd = applyStatusEffect(sDnd, actorId, 'sprint_surge', 5);
      expect(resolveStatusMovementSpeedMultiplier(doubledDnd, actorId)).toBe(2);
      expect(evaluateDnD35eEntityDAG(doubledDnd, actorId)?.dagResult.speed).toBe(200);
      expect(computeActorTacticalLandSpeedFt(doubledDnd, actorId, 30)).toBe(60);

      // Classic 100 -> 50 (limping) and 100 -> 200 (2x) + suspension ward check
      const classicBase = buildClassicArena('default');
      const classicWithDouble: GameState = {
        ...classicBase,
        campaign: {
          ...classicBase.campaign,
          status: {
            ...classicBase.campaign.status,
            sprint_surge: {
              id: 'sprint_surge',
              name: 'Sprint Surge',
              description: 'Doubles speed.',
              color: '#38bdf8',
              detrimental: false,
              movementSpeedMultiplier: 2
            },
            limping_ward: {
              id: 'limping_ward',
              name: 'Limping Ward',
              description: 'Suspends wound slows.',
              color: '#a3e635',
              detrimental: false
            }
          }
        }
      };
      const playerId = classicWithDouble.entities[0]!;
      const actor = getComponent(classicWithDouble, playerId, ComponentType.Actor)!;
      const normalized = addComponent(classicWithDouble, playerId, { ...actor, speed: 100 });

      const limped = applyStatusEffect(normalized, playerId, 'limping', 5);
      expect(computeClassicEffectiveStats(limped, playerId).speed).toBe(50);

      const warded = applyStatusEffect(limped, playerId, 'limping_ward', 5, undefined, undefined, {
        grantedTags: [buildSuspendStatusEffectKey('limping')]
      });
      expect(resolveStatusMovementSpeedMultiplier(warded, playerId)).toBe(1);
      expect(computeClassicEffectiveStats(warded, playerId).speed).toBe(100);

      const doubled = applyStatusEffect(normalized, playerId, 'sprint_surge', 5);
      expect(computeClassicEffectiveStats(doubled, playerId).speed).toBe(200);

      // Option 1: single status combining additive statModifiers.speed + movementSpeedMultiplier
      const hybridDnd: GameState = {
        ...dndWithDouble,
        campaign: {
          ...dndWithDouble.campaign,
          status: {
            ...dndWithDouble.campaign.status,
            quicksilver_stride: {
              id: 'quicksilver_stride',
              name: 'Quicksilver Stride',
              description: '+10 ft and doubles movement speed.',
              color: '#38bdf8',
              detrimental: false,
              statModifiers: { speed: 10 },
              movementSpeedMultiplier: 2
            }
          }
        }
      };
      const { state: sHyb, actorId: hybId } = spawnLiveFighter(hybridDnd);
      const quicksilverDnd = applyStatusEffect(sHyb, hybId, 'quicksilver_stride', 5);
      expect(computeActorTacticalLandSpeedFt(quicksilverDnd, hybId, 30)).toBe(80);

      // Haste 2x cap honored even when combined with a speed multiplier (20 ft Dwarf: +20 cap -> 40 -> 0.5x = 20 ft)
      const hastedAndLimped = applyStatusEffect(
        applyStatusEffect(sHyb, hybId, 'haste', 5, undefined, undefined, {
          grantedTags: [DND35E_COMBAT_EFFECT_TAG.HasteActive]
        }),
        hybId,
        'limping',
        5
      );
      expect(computeActorTacticalLandSpeedFt(hastedAndLimped, hybId, 20)).toBe(20);
    });
  });

  describe('2. Status conditionFlags, customStatModifiers & fallback bridge', () => {
    it('projects sleeping -> helpless (-4 AC, loses_dex_to_ac, skipsTurn: true)', () => {
      const { state, actorId } = spawnLiveFighter(buildDnD35Arena());
      const baseEval = evaluateDnD35eEntityDAG(state, actorId)!;
      const asleep = applyStatusEffect(state, actorId, 'sleeping', 5);
      const asleepEval = evaluateDnD35eEntityDAG(asleep, actorId)!;

      expect(shouldSkipTurn(asleep, actorId)).toBe(true);
      expect(asleepEval.selfTags).toContain('condition:helpless');
      const condSemantics = resolveActorConditionSemantics(asleep, actorId);
      expect(condSemantics.activeFlags).toContain('helpless');
      expect(condSemantics.skipsTurn).toBe(true);
      expect(asleepEval.ruleOverrides.some((r) => r.ruleKey === 'loses_dex_to_ac' && r.value === true)).toBe(true);
      // helpless.json applies -4 untyped AC modifier (12 -> 8) plus loses_dex_to_ac rule override
      expect(asleepEval.dagResult.acBreakdown.fullAC).toBe(baseEval.dagResult.acBreakdown.fullAC - 4);
    });

    it('wires divine_blessing, divine_wrath, haste, and bless typed modifiers without double-counting', () => {
      const { state, actorId } = spawnLiveFighter(buildDnD35Arena('realms-of-shroudgarde'));
      const base = evaluateDnD35eEntityDAG(state, actorId)!.dagResult;

      const blessed = applyStatusEffect(state, actorId, 'divine_blessing', 10);
      const blessedDag = evaluateDnD35eEntityDAG(blessed, actorId)!.dagResult;
      expect(blessedDag.attackBonus).toBe(base.attackBonus + 1);
      expect(blessedDag.acBreakdown.fullAC).toBe(base.acBreakdown.fullAC + 1);
      expect(blessedDag.saves.fort).toBe(base.saves.fort + 1);
      expect(blessedDag.saves.ref).toBe(base.saves.ref + 1);
      expect(blessedDag.saves.will).toBe(base.saves.will + 1);

      const wrath = applyStatusEffect(state, actorId, 'divine_wrath', 10);
      const wrathDag = evaluateDnD35eEntityDAG(wrath, actorId)!.dagResult;
      expect(wrathDag.attackBonus).toBe(base.attackBonus - 2);
      expect(wrathDag.acBreakdown.fullAC).toBe(base.acBreakdown.fullAC - 2);
      expect(wrathDag.saves.fort).toBe(base.saves.fort - 2);
      expect(wrathDag.saves.ref).toBe(base.saves.ref - 2);
      expect(wrathDag.saves.will).toBe(base.saves.will - 2);

      const hasted = applyStatusEffect(state, actorId, 'haste', 10);
      expect(evaluateDnD35eEntityDAG(hasted, actorId)!.dagResult.speed).toBe(base.speed + 30);

      const blessSpell = applyStatusEffect(state, actorId, 'bless', 10);
      expect(evaluateDnD35eEntityDAG(blessSpell, actorId)!.dagResult.attackBonus).toBe(base.attackBonus + 1);

      // land_speed customStatModifiers + legacy statModifiers.speed deduplicates without double-counting
      const withAliasStatus: GameState = {
        ...state,
        campaign: {
          ...state.campaign,
          status: {
            ...state.campaign.status,
            stride_alias_test: {
              id: 'stride_alias_test',
              name: 'Stride Alias Test',
              description: 'Tests land_speed dedupe.',
              color: '#38bdf8',
              detrimental: false,
              statModifiers: { speed: 10 },
              customStatModifiers: [
                { id: 'stride_alias_land', targetStat: 'land_speed', value: 10, bonusType: 'enhancement', category: 'general' }
              ]
            }
          }
        }
      };
      const aliased = applyStatusEffect(withAliasStatus, actorId, 'stride_alias_test', 5);
      expect(computeActorTacticalLandSpeedFt(aliased, actorId, 30)).toBe(40);
    });
  });

  describe('3. All 5 Campaigns Alignment (loadCampaignFromDisk)', () => {
    it('loads SRD canonical items, statuses, and valid fields across both dnd35e campaigns', () => {
      for (const campId of ['dnd35e-crypt', 'realms-of-shroudgarde'] as const) {
        const campaign = loadCampaignFromDisk(campId);
        // Canonical SRD armor & produce loaded from ruleset base
        expect(getDnD35ItemDefinition(campaign, 'chainmail')?.armorStats?.isMetal).toBe(true);
        expect(getDnD35ItemDefinition(campaign, 'scale_mail')?.armorStats?.isMetal).toBe(true);
        expect(getDnD35ItemDefinition(campaign, 'leather_armor')?.armorStats?.isMetal).toBe(false);
        expect(getDnD35ItemDefinition(campaign, 'short_sword')).toBeDefined();
        expect(getDnD35ItemDefinition(campaign, 'fertilized_egg')).toBeDefined();
        expect(getDnD35ItemDefinition(campaign, 'barn_egg')).toBeDefined();
        expect(getDnD35ItemDefinition(campaign, 'fresh_milk')).toBeDefined();
        expect(getDnD35ItemDefinition(campaign, 'raw_wool')).toBeDefined();

        // Canonical statuses merged from ruleset base
        expect(campaign.status['poison']?.resistedByStatusIds).toContain('antitoxin');
        expect(campaign.status['antitoxin']).toBeDefined();
        expect(campaign.status['burning']?.perTurnDamage).toBe(2);
        expect(campaign.status['regeneration']?.perTurnHeal).toBe(2);
        expect(campaign.status['limping']?.movementSpeedMultiplier).toBe(0.5);
        expect(campaign.status['snared']?.movementSpeedMultiplier).toBe(0.5);
        expect(campaign.status['sleeping']?.conditionFlags).toContain('helpless');
      }

      const crypt = loadCampaignFromDisk('dnd35e-crypt');
      expect(crypt.fields['smoke']?.tags).toContain('smoke');
      expect(crypt.status['haste']?.statModifiers?.speed).toBe(30);

      const realms = loadCampaignFromDisk('realms-of-shroudgarde');
      expect(realms.fields['fire_field']?.damagePerTurn).toBe(5);
      expect(realms.fields['fire_field']?.blocksSight).toBe(false);
      expect(realms.fields['poison_cloud']?.statusEffectId).toBe('poison');
      expect(realms.fields['poison_cloud']?.blocksSight).toBe(true);
      expect(realms.status['confusion']?.detrimental).toBe(true);
      expect(realms.status['bless']?.customStatModifiers?.[0]?.bonusType).toBe('morale');
    });

    it('aligns classic campaigns (default, megacampaign, shroudgarde)', () => {
      const def = loadCampaignFromDisk('default');
      const mega = loadCampaignFromDisk('megacampaign');
      const sg = loadCampaignFromDisk('shroudgarde');

      for (const camp of [def, mega, sg]) {
        expect(camp.status['poison']?.resistedByStatusIds).toContain('antitoxin');
        expect(camp.status['antitoxin']).toBeDefined();
        expect(camp.status['regeneration']?.perTurnHeal).toBe(1);
        expect(camp.fields['smoke']?.tags).toContain('smoke');
      }

      expect(def.status['limping']?.movementSpeedMultiplier).toBe(0.5);
      expect(def.status['snared']?.movementSpeedMultiplier).toBe(0.5);
      expect(def.status['sleeping']?.conditionFlags).toContain('helpless');

      // Shared item parity (short_sword weight/attackBonus/baseValue, bones/hay_bale organic, clean wands)
      expect(mega.items['short_sword']?.weight).toBe(3);
      expect(mega.items['short_sword']?.equippable?.attackBonus).toBe(3);
      expect(mega.items['short_sword']?.baseValue).toBe(10);
      expect(def.items['short_sword']?.baseValue).toBe(10);
      expect(mega.items['bones']?.tags).toContain('organic');
      expect(sg.items['hay_bale']?.tags).toContain('organic');

      for (const wandId of ['wand_of_fire', 'wand_of_lightning'] as const) {
        expect(def.items[wandId]?.baseValue).toBe(150);
        expect(mega.items[wandId]?.baseValue).toBe(150);
        expect(sg.items[wandId]?.baseValue).toBe(150);
        expect('charges' in ((sg.items[wandId]?.zappable ?? {}) as Record<string, unknown>)).toBe(false);
      }

      for (const [itemId, expectedValue] of [
        ['apple', 5],
        ['food_ration', 10],
        ['health_potion', 20],
        ['potion_haste', 40],
        ['scroll_identify', 15]
      ] as const) {
        expect(def.items[itemId]?.baseValue).toBe(expectedValue);
        expect(mega.items[itemId]?.baseValue).toBe(expectedValue);
        expect(sg.items[itemId]?.baseValue).toBe(expectedValue);
      }
    });
  });

  describe('4. Canonical isMaterialMetallic SPOC consolidation across all 5 D&D 3.5e callers', () => {
    it('honors custom campaign material registries and canonical overrides across every caller', () => {
      const base = buildDnD35Arena();
      const customState: GameState = {
        ...base,
        campaign: {
          ...base.campaign,
          rules: {
            ...base.campaign.rules,
            materials: {
              ...(base.campaign.rules.materials ?? {}),
              chitin: { id: 'chitin', label: 'Chitin', isMetal: false },
              orichalcum: { id: 'orichalcum', label: 'Orichalcum', isMetal: true }
            }
          }
        }
      };

      expect(isMaterialMetallic(customState, 'chitin', ['metal'], true)).toBe(false);
      expect(isMaterialMetallic(customState, 'orichalcum', [], false)).toBe(true);
      expect(isMaterialMetallic(customState, 'dragonhide', ['metal'], true)).toBe(false);
      expect(isMaterialMetallic(customState, 'darkwood', ['metal'], true)).toBe(false);
      expect(isMaterialMetallic(customState, 'cold_iron', [], false)).toBe(true);
      expect(isMaterialMetallic(customState, 'mithral', [], false)).toBe(true);

      // Caller 1: invariant_enforcement (`no_metal_armor_or_shield`)
      const { state: s1, actorId: druidId } = spawnLiveFighter(customState);
      const { state: s2, itemEntityId: chitinMailId } = equipItemInSlot(s1, druidId, 'torso', {
        itemId: 'chainmail',
        specialMaterial: 'chitin'
      });
      expect(evaluateItemAgainstInvariantRule(s2, chitinMailId, ['no_metal_armor_or_shield'], true)).toBeUndefined();

      const { state: s3, itemEntityId: ironMailId } = equipItemInSlot(s1, druidId, 'torso', {
        itemId: 'chainmail'
      });
      expect(evaluateItemAgainstInvariantRule(s3, ironMailId, ['no_metal_armor_or_shield'], true)).toBeDefined();

      // Caller 2: on_hit_rider_strategies (`findEquippedRustTargetMetalItem`)
      expect(findEquippedRustTargetMetalItem(s2, druidId)).toBeUndefined();
      expect(findEquippedRustTargetMetalItem(s3, druidId)?.itemEntityId).toBe(ironMailId);

      // Caller 3: special_materials (`resolveEffectiveArmorStats`)
      const chainDef = getDnD35ItemDefinition(customState.campaign, 'chainmail')!;
      expect(resolveEffectiveArmorStats(chainDef, { state: customState, materialOverride: 'chitin' })?.isMetal).toBe(
        false
      );
      expect(
        resolveEffectiveArmorStats(chainDef, { state: customState, materialOverride: 'orichalcum' })?.isMetal
      ).toBe(true);

      // Caller 4: item_crafting (`isItemMetalMaterial`)
      expect(
        isItemMetalMaterial(
          chainDef,
          {
            type: ComponentType.Item,
            instanceId: toItemInstanceId(chitinMailId),
            itemId: 'chainmail',
            quantity: 1,
            weight: 40,
            identified: true,
            specialMaterial: 'chitin'
          },
          customState
        )
      ).toBe(false);
      expect(
        isItemMetalMaterial(
          chainDef,
          {
            type: ComponentType.Item,
            instanceId: toItemInstanceId(ironMailId),
            itemId: 'chainmail',
            quantity: 1,
            weight: 40,
            identified: true,
            specialMaterial: 'cold_iron'
          },
          customState
        )
      ).toBe(true);

      // Composite prefixed material tags behave consistently with bare tags; explicit non_metal overrides
      expect(isMaterialMetallic(customState, undefined, ['material:wood', 'material:iron'], false)).toBe(true);
      expect(isMaterialMetallic(customState, undefined, ['material:iron', 'material:wood'], false)).toBe(true);
      expect(isMaterialMetallic(customState, undefined, ['material:non_metal', 'material:iron'], true)).toBe(false);

      // Caller 5: semantic_tags_context (`resolveEntitySituationalTagContext`)
      const chitinCtx = resolveEntitySituationalTagContext(s2, druidId, getDnD35EntityData(s2, druidId));
      const ironCtx = resolveEntitySituationalTagContext(s3, druidId, getDnD35EntityData(s3, druidId));
      expect(chitinCtx.isMetalArmorOrShield).toBe(false);
      expect(ironCtx.isMetalArmorOrShield).toBe(true);

      // Metal weapons equipped without armor must NEVER emit isMetalArmorOrShield / armor:metal
      const { state: sWeaponOnly } = equipItemInSlot(s1, druidId, 'main_hand', {
        itemId: 'longsword',
        specialMaterial: 'cold_iron'
      });
      const weaponOnlyCtx = resolveEntitySituationalTagContext(
        sWeaponOnly,
        druidId,
        getDnD35EntityData(sWeaponOnly, druidId)
      );
      expect(weaponOnlyCtx.isMetalArmorOrShield).toBe(false);
    });
  });

  describe('5. scanCampaignDrift negative calibration (temp fixture)', () => {
    it('detects drifted shadow copies, redundant identical shadow copies, and dangling reaction status refs', () => {
      const tempRoot = mkdtempSync(join(tmpdir(), 'm251-drift-'));
      try {
        const campDir = join(tempRoot, 'public', 'data', 'campaigns', 'test-dnd');
        mkdirSync(campDir, { recursive: true });
        writeFileSync(join(campDir, 'manifest.json'), JSON.stringify({ id: 'test-dnd', rulesetId: 'dnd35e' }));
        writeFileSync(
          join(campDir, 'items.json'),
          JSON.stringify({
            chainmail: { id: 'chainmail', weight: 99 },
            leather_armor: { id: 'leather_armor', weight: 15 }
          })
        );
        writeFileSync(
          join(campDir, 'reactions.json'),
          JSON.stringify([
            {
              id: 'bad_reaction',
              verb: 'touch',
              consequences: [{ type: 'apply_status', statusId: 'nonexistent_status' }]
            }
          ])
        );

        const output = scanCampaignDrift(tempRoot, {
          baseStatusMap: {},
          baseEffectsMap: {},
          baseItemsMap: {
            chainmail: { id: 'chainmail', weight: 40 },
            leather_armor: { id: 'leather_armor', weight: 15 }
          },
          knownConditionAndStatusIds: new Set<string>(['poison']),
          knownItemIds: new Set<string>(['chainmail', 'leather_armor']),
          knownEffectIds: new Set<string>()
        });

        expect(output.driftEntries.some((d) => d.code === 'shadow_copy_drifts_from_ruleset_base' && d.entryId === 'chainmail')).toBe(true);
        expect(output.driftEntries.some((d) => d.code === 'redundant_ruleset_shadow_copy' && d.entryId === 'leather_armor')).toBe(true);
        expect(output.driftEntries.some((d) => d.code === 'dangling_reaction_status_ref' && d.entryId === 'bad_reaction')).toBe(true);
      } finally {
        rmSync(tempRoot, { recursive: true, force: true });
      }
    });
  });

  // Sanity guard for unused type import elimination
  it('verifies status component stays pure JSON-serializable', () => {
    const { state, actorId } = spawnLiveFighter(buildDnD35Arena());
    const limped = applyStatusEffect(state, actorId, 'limping', 3);
    const comp = getComponent(limped, actorId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(JSON.parse(JSON.stringify(comp))).toEqual(comp);
  });
});
