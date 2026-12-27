/**
 * @file Exhaustive table-driven regression matrix covering orthogonal sight,
 * invisibility, natural vs. magical darkness, magical visual vs. natural physical
 * obscurement (fog clouds, foliage, explicit tile profiles), origin-vs-target
 * asymmetry, range cutoffs, Blinded + pinpoint senses, Incorporeal non-visual
 * miss chance, and live melee/ranged/spell-strike/stealth callers.
 */

import { describe, expect, it } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../../src/core/rng.ts';
import { setTileIdAt } from '../../../src/map/map_accessor.ts';
import { createRoundActionBudget } from '../../../src/rulesets/dnd35e/action_economy.ts';
import type { CharacterCreationDraft } from '../../../src/rulesets/dnd35e/builder/builder_types.ts';
import { evaluateDnD35eEntityDAG } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { resolveDnD35eRangedAttack } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_ranged_adapter.ts';
import { resolveAttackRoll } from '../../../src/rulesets/dnd35e/combat/attack_roll.ts';
import { resolveStrikePreAttackContext } from '../../../src/rulesets/dnd35e/combat/combat_exchange_phases.ts';
import { spawnSummonedRaceActor } from '../../../src/rulesets/dnd35e/companions/companion_spawning.ts';
import { DND35E_RULE_KEY, DND35E_TRAIT_TAG } from '../../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { executeDnD35eSpellCast } from '../../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { resolveIterativeSpellStrike } from '../../../src/rulesets/dnd35e/magic/spell_strike_resolver.ts';
import { evaluateConcealmentAndSenses } from '../../../src/rulesets/dnd35e/spatial/cover_senses.ts';
import { resolveActorCombatConcealment } from '../../../src/rulesets/dnd35e/spatial/sense_resolver.ts';
import { canActorEnterStealth, evaluateStealthDetection } from '../../../src/rulesets/dnd35e/spatial/stealth_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { spawnItem } from '../../../src/core/ecs/ecs_item_promoter.ts';
import {
  ComponentType,
  type FieldComponent,
  type FighterComponent,
  type PositionComponent,
  type StatusEffectsComponent,
  type TagsComponent
} from '../../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../../src/types/game-state.types.ts';
import { createLiveDnD35eActor, levelUpActorTo } from '../../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';

const ARENA_WIDTH = 40;
const ARENA_HEIGHT = 20;
const OBSERVER_X = 5;
const OBSERVER_Y = 5;

const ITEM_PIERCE_MAGICAL_ID = 'matrix_lens_pierce_magical';
const ITEM_PIERCE_NATURAL_ID = 'matrix_lens_pierce_natural';
const TILE_LIGHT_FOLIAGE = 'matrix_light_foliage';
const TILE_DENSE_FOLIAGE = 'matrix_dense_foliage';
const TILE_EXPLICIT_SMOKE = 'matrix_explicit_smoke';

function makeDraft(overrides: Partial<CharacterCreationDraft> & { readonly classId: string }): CharacterCreationDraft {
  return {
    characterName: 'Matrix Actor',
    raceId: 'human',
    alignment: 'NG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 48,
    baseAbilityScores: { str: 14, dex: 14, con: 16, int: 18, wis: 14, cha: 12 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { concentration: 14, hide: 8 },
    selectedFeats: ['combat_casting'],
    knownSpells: [],
    equipmentMode: 'custom',
    customEquipmentItems: [],
    ...overrides
  };
}

function makeRuleOverrideItem(id: string, ruleKey: string): Record<string, unknown> {
  return {
    id,
    name: id,
    glyph: ']',
    fg: '#74b9ff',
    bg: 'transparent',
    category: 'accessory',
    weight: 1,
    slot: 'head',
    effectBundle: {
      bundleId: `${id}_bundle`,
      name: id,
      category: 'trait',
      usageMode: 'passive',
      modifiers: [],
      ruleOverrides: [{ id: `${id}_rule`, ruleKey, value: true, priority: 20 }],
      grantedTags: [],
      immunities: [],
      vulnerabilities: [],
      energyResistances: {},
      activatedAbilities: [],
      classSkillsAdded: [],
      grantedFeats: [],
      virtualFeatGrants: []
    }
  };
}

function buildMatrixArena(): GameState {
  initRNG(314159);
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  const base = buildOpenArenaState(campaign, {
    width: ARENA_WIDTH,
    height: ARENA_HEIGHT,
    playerX: OBSERVER_X,
    playerY: OBSERVER_Y
  }).state;
  return {
    ...base,
    campaign: {
      ...base.campaign,
      items: {
        ...base.campaign.items,
        [ITEM_PIERCE_MAGICAL_ID]: makeRuleOverrideItem(
          ITEM_PIERCE_MAGICAL_ID,
          DND35E_RULE_KEY.PierceMagicalConcealment
        ) as GameState['campaign']['items'][string],
        [ITEM_PIERCE_NATURAL_ID]: makeRuleOverrideItem(
          ITEM_PIERCE_NATURAL_ID,
          DND35E_RULE_KEY.PierceNaturalConcealment
        ) as GameState['campaign']['items'][string]
      },
      tiles: {
        ...base.campaign.tiles,
        [TILE_LIGHT_FOLIAGE]: {
          id: TILE_LIGHT_FOLIAGE,
          name: 'Light Foliage',
          glyph: '"',
          fg: '#2ecc71',
          bg: '#000000',
          walkable: true,
          transparent: true,
          tags: ['light_foliage']
        },
        [TILE_DENSE_FOLIAGE]: {
          id: TILE_DENSE_FOLIAGE,
          name: 'Dense Foliage',
          glyph: '&',
          fg: '#1e8449',
          bg: '#000000',
          walkable: true,
          transparent: true,
          tags: ['dense_foliage']
        },
        [TILE_EXPLICIT_SMOKE]: {
          id: TILE_EXPLICIT_SMOKE,
          name: 'Thick Chimney Smoke',
          glyph: '%',
          fg: '#7f8c8d',
          bg: '#000000',
          walkable: true,
          transparent: true,
          tags: [],
          obscurementProfile: {
            kind: 'natural_physical',
            closeRangeFt: 5,
            closeRangeConcealmentPercent: 20,
            distantConcealmentPercent: 50
          }
        }
      }
    }
  };
}

function spawnActor(
  state: GameState,
  draft: CharacterCreationDraft,
  opts: {
    readonly x: number;
    readonly y: number;
    readonly faction?: 'player' | 'monster';
    readonly level?: number;
    readonly isPlayer?: boolean;
  }
): { readonly state: GameState; readonly id: EntityId } {
  const created = createLiveDnD35eActor(state, draft, {
    ...(opts.isPlayer !== undefined ? { isPlayer: opts.isPlayer } : {}),
    x: opts.x,
    y: opts.y,
    factionId: opts.faction === 'monster' ? 'monsters' : 'player'
  });
  let next = created.state;
  const id = created.entityId;
  if ((opts.level ?? 1) > 1) {
    next = levelUpActorTo(next, id, draft.classId, opts.level!);
  }
  const dnd = getDnD35EntityData(next, id);
  next = setDnD35EntityData(next, id, { ...dnd, actionBudget: createRoundActionBudget({}) });
  const fighter = getComponent(next, id, ComponentType.Fighter) as FighterComponent;
  next = addComponent(next, id, { ...fighter, hp: 60, maxHp: 60 });
  return { state: next, id };
}

function castLive(
  state: GameState,
  casterId: EntityId,
  targetPos: { readonly x: number; readonly y: number; readonly z: number },
  spellId: string,
  classId = 'wizard'
): GameState {
  const res = executeDnD35eSpellCast(state, casterId, targetPos, {
    classId,
    spellId,
    bypassSlotSpend: true,
    bypassActionCost: true,
    casterLevelOverride: 13
  });
  expect(res.success).toBe(true);
  return res.state;
}

function equipCustomItem(state: GameState, actorId: EntityId, itemDefId: string): GameState {
  const [withItem, itemId] = spawnItem(state, itemDefId, 0, 0);
  return addComponent(withItem, actorId, {
    type: ComponentType.Equipment,
    slots: [{ id: 'head_1', slotType: 'head', equippedItem: itemId }]
  });
}

function addCondition(state: GameState, actorId: EntityId, conditionId: string): GameState {
  const dnd = getDnD35EntityData(state, actorId);
  return setDnD35EntityData(state, actorId, {
    ...dnd,
    conditions: dnd.conditions.includes(conditionId) ? dnd.conditions : [...dnd.conditions, conditionId]
  });
}

function addStatus(state: GameState, actorId: EntityId, effectId: string, sourceEntityId: EntityId): GameState {
  const existing = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  return addComponent(state, actorId, {
    type: ComponentType.StatusEffects,
    activeEffects: [...(existing?.activeEffects ?? []), { effectId, sourceEntityId, duration: 10 }]
  } as StatusEffectsComponent);
}

function placeField(
  state: GameState,
  x: number,
  y: number,
  radiusFt: number,
  field: Omit<FieldComponent, 'type' | 'radiusFt'>
): GameState {
  const [s1, fieldId] = createEntity(state);
  const s2 = addComponent(s1, fieldId, { type: ComponentType.Position, x, y, z: 0 } as PositionComponent);
  return addComponent(s2, fieldId, {
    type: ComponentType.Field,
    radiusFt,
    ...field
  } as FieldComponent);
}

function setActorPos(state: GameState, actorId: EntityId, x: number, y: number): GameState {
  const prev = getComponent(state, actorId, ComponentType.Position) as PositionComponent;
  return addComponent(state, actorId, { ...prev, x, y, z: 0 });
}

function setActorSenses(
  state: GameState,
  actorId: EntityId,
  senses: Partial<{
    readonly lowLightVision: boolean;
    readonly darkvisionRangeFt: number;
    readonly blindsenseRangeFt: number;
    readonly blindsightRangeFt: number;
    readonly tremorsenseRangeFt: number;
    readonly scentRangeFt: number;
    readonly seeInDarkness: boolean;
    readonly seeInvisibility: boolean;
    readonly trueSeeingRangeFt: number;
  }>
): GameState {
  const dnd = getDnD35EntityData(state, actorId);
  return setDnD35EntityData(state, actorId, {
    ...dnd,
    senses: {
      lowLightVision: false,
      darkvisionRangeFt: 0,
      blindsenseRangeFt: 0,
      blindsightRangeFt: 0,
      tremorsenseRangeFt: 0,
      scentRangeFt: 0,
      ...senses
    }
  });
}

function withAmbientIllumination(state: GameState, illumination: 'bright' | 'shadowy' | 'darkness'): GameState {
  const area = state.campaign.areas[state.currentAreaId];
  return {
    ...state,
    campaign: {
      ...state.campaign,
      areas: {
        ...state.campaign.areas,
        [state.currentAreaId]: {
          ...(area ?? { id: state.currentAreaId, name: state.currentAreaId }),
          ambientIllumination: illumination
        } as GameState['campaign']['areas'][string]
      }
    }
  };
}

function setTile(state: GameState, x: number, y: number, tileId: string): GameState {
  return { ...state, map: setTileIdAt(state.map, x, y, tileId) };
}

interface MatrixFixture {
  readonly state: GameState;
  readonly observerId: EntityId;
  readonly targetId: EntityId;
}

function createPairFixture(targetX = 7, targetY = 5): MatrixFixture {
  let state = buildMatrixArena();
  const obs = spawnActor(state, makeDraft({ classId: 'wizard' }), {
    x: OBSERVER_X,
    y: OBSERVER_Y,
    level: 11,
    isPlayer: true
  });
  state = obs.state;
  const tgt = spawnActor(state, makeDraft({ classId: 'wizard' }), {
    x: targetX,
    y: targetY,
    level: 11,
    faction: 'monster'
  });
  return { state: tgt.state, observerId: obs.id, targetId: tgt.id };
}

describe('Orthogonal Perception, Concealment, Origin-vs-Target & Bypass Matrix', () => {
  type ConcealmentChannelId =
    | 'clear'
    | 'invisible'
    | 'natural_darkness'
    | 'magical_darkness'
    | 'blur_20'
    | 'displacement_50'
    | 'magic_fog_50'
    | 'fog_cloud_20'
    | 'fog_cloud_50'
    | 'light_foliage_20'
    | 'dense_foliage_50'
    | 'explicit_smoke_50';

  type ModifierSourceId =
    | 'none'
    | 'obs_see_invisibility'
    | 'obs_true_seeing'
    | 'obs_blindsight'
    | 'obs_darkvision'
    | 'obs_darkvision_see_in_darkness'
    | 'obs_pierce_magical'
    | 'obs_pierce_natural'
    | 'tgt_glitterdust'
    | 'tgt_faerie_fire'
    | 'tgt_dusted';

  const applyChannel = (fx: MatrixFixture, channel: ConcealmentChannelId): GameState => {
    const tgtPos = getComponent(fx.state, fx.targetId, ComponentType.Position) as PositionComponent;
    switch (channel) {
      case 'clear':
        return fx.state;
      case 'invisible':
        return addCondition(fx.state, fx.targetId, 'invisible');
      case 'natural_darkness':
        return withAmbientIllumination(fx.state, 'darkness');
      case 'magical_darkness':
        return placeField(fx.state, tgtPos.x, tgtPos.y, 10, {
          fieldType: 'magical_darkness',
          duration: 10,
          illuminationOverride: { level: 'darkness', spellLevel: 2, descriptors: ['darkness'] }
        });
      case 'blur_20':
        return castLive(fx.state, fx.targetId, { x: tgtPos.x, y: tgtPos.y, z: 0 }, 'blur');
      case 'displacement_50':
        return castLive(fx.state, fx.targetId, { x: tgtPos.x, y: tgtPos.y, z: 0 }, 'displacement');
      case 'magic_fog_50':
        return placeField(fx.state, tgtPos.x - 1, tgtPos.y, 10, {
          fieldType: 'illusory_mist',
          duration: 10,
          obscurementProfile: {
            kind: 'magical_visual',
            closeRangeFt: 5,
            closeRangeConcealmentPercent: 20,
            distantConcealmentPercent: 50
          }
        });
      case 'fog_cloud_20': {
        const s1 = setActorPos(fx.state, fx.targetId, OBSERVER_X + 1, OBSERVER_Y);
        return castLive(s1, fx.observerId, { x: OBSERVER_X + 1, y: OBSERVER_Y, z: 0 }, 'fog_cloud');
      }
      case 'fog_cloud_50':
        return castLive(fx.state, fx.observerId, { x: tgtPos.x - 1, y: tgtPos.y, z: 0 }, 'fog_cloud');
      case 'light_foliage_20':
        return setTile(fx.state, tgtPos.x, tgtPos.y, TILE_LIGHT_FOLIAGE);
      case 'dense_foliage_50':
        return setTile(fx.state, tgtPos.x, tgtPos.y, TILE_DENSE_FOLIAGE);
      case 'explicit_smoke_50':
        return setTile(fx.state, tgtPos.x, tgtPos.y, TILE_EXPLICIT_SMOKE);
    }
  };

  const applyModifier = (state: GameState, fx: MatrixFixture, mod: ModifierSourceId): GameState => {
    switch (mod) {
      case 'none':
        return state;
      case 'obs_see_invisibility':
        return castLive(state, fx.observerId, { x: OBSERVER_X, y: OBSERVER_Y, z: 0 }, 'see_invisibility');
      case 'obs_true_seeing':
        return castLive(state, fx.observerId, { x: OBSERVER_X, y: OBSERVER_Y, z: 0 }, 'true_seeing');
      case 'obs_blindsight':
        return castLive(state, fx.observerId, { x: OBSERVER_X, y: OBSERVER_Y, z: 0 }, 'blindsight');
      case 'obs_darkvision':
        return setActorSenses(state, fx.observerId, { darkvisionRangeFt: 60 });
      case 'obs_darkvision_see_in_darkness':
        return setActorSenses(state, fx.observerId, { darkvisionRangeFt: 60, seeInDarkness: true });
      case 'obs_pierce_magical':
        return equipCustomItem(state, fx.observerId, ITEM_PIERCE_MAGICAL_ID);
      case 'obs_pierce_natural':
        return equipCustomItem(state, fx.observerId, ITEM_PIERCE_NATURAL_ID);
      case 'tgt_glitterdust':
        return addStatus(state, fx.targetId, 'spell:glitterdust', fx.observerId);
      case 'tgt_faerie_fire':
        return addStatus(state, fx.targetId, 'spell:faerie_fire', fx.observerId);
      case 'tgt_dusted': {
        const existing = getComponent(state, fx.targetId, ComponentType.Tags) as TagsComponent | undefined;
        return addComponent(state, fx.targetId, {
          type: ComponentType.Tags,
          tags: [...(existing?.tags ?? []), 'dusted']
        } as TagsComponent);
      }
    }
  };

  const MATRIX_CASES: ReadonlyArray<readonly [ConcealmentChannelId, ModifierSourceId, number]> = [
    // Baseline (no modifier)
    ['clear', 'none', 0],
    ['invisible', 'none', 50],
    ['natural_darkness', 'none', 50],
    ['magical_darkness', 'none', 50],
    ['blur_20', 'none', 20],
    ['displacement_50', 'none', 50],
    ['magic_fog_50', 'none', 50],
    ['fog_cloud_20', 'none', 20],
    ['fog_cloud_50', 'none', 50],
    ['light_foliage_20', 'none', 20],
    ['dense_foliage_50', 'none', 50],
    ['explicit_smoke_50', 'none', 50],

    // See Invisibility (observer) — invisibility ONLY
    ['invisible', 'obs_see_invisibility', 0],
    ['natural_darkness', 'obs_see_invisibility', 50],
    ['magical_darkness', 'obs_see_invisibility', 50],
    ['blur_20', 'obs_see_invisibility', 20],
    ['displacement_50', 'obs_see_invisibility', 50],
    ['magic_fog_50', 'obs_see_invisibility', 50],
    ['fog_cloud_50', 'obs_see_invisibility', 50],
    ['dense_foliage_50', 'obs_see_invisibility', 50],

    // True Seeing (observer, in range) — invis + darkness + magical visual, NEVER physical fog/foliage
    ['invisible', 'obs_true_seeing', 0],
    ['natural_darkness', 'obs_true_seeing', 0],
    ['magical_darkness', 'obs_true_seeing', 0],
    ['blur_20', 'obs_true_seeing', 0],
    ['displacement_50', 'obs_true_seeing', 0],
    ['magic_fog_50', 'obs_true_seeing', 0],
    ['fog_cloud_20', 'obs_true_seeing', 20],
    ['fog_cloud_50', 'obs_true_seeing', 50],
    ['light_foliage_20', 'obs_true_seeing', 20],
    ['dense_foliage_50', 'obs_true_seeing', 50],
    ['explicit_smoke_50', 'obs_true_seeing', 50],

    // Blindsight (observer, 30 ft) — ALL visual concealment
    ['invisible', 'obs_blindsight', 0],
    ['natural_darkness', 'obs_blindsight', 0],
    ['magical_darkness', 'obs_blindsight', 0],
    ['displacement_50', 'obs_blindsight', 0],
    ['fog_cloud_50', 'obs_blindsight', 0],
    ['dense_foliage_50', 'obs_blindsight', 0],

    // Darkvision vs. See in Darkness
    ['natural_darkness', 'obs_darkvision', 0],
    ['magical_darkness', 'obs_darkvision', 50],
    ['magical_darkness', 'obs_darkvision_see_in_darkness', 0],

    // RuleOverride: pierce_magical_concealment — invis + Blur + Displacement + magical fog only
    ['invisible', 'obs_pierce_magical', 0],
    ['blur_20', 'obs_pierce_magical', 0],
    ['displacement_50', 'obs_pierce_magical', 0],
    ['magic_fog_50', 'obs_pierce_magical', 0],
    ['natural_darkness', 'obs_pierce_magical', 50],
    ['magical_darkness', 'obs_pierce_magical', 50],
    ['fog_cloud_50', 'obs_pierce_magical', 50],
    ['dense_foliage_50', 'obs_pierce_magical', 50],
    ['explicit_smoke_50', 'obs_pierce_magical', 50],

    // RuleOverride: pierce_natural_concealment — physical fog + foliage + smoke only
    ['fog_cloud_20', 'obs_pierce_natural', 0],
    ['fog_cloud_50', 'obs_pierce_natural', 0],
    ['light_foliage_20', 'obs_pierce_natural', 0],
    ['dense_foliage_50', 'obs_pierce_natural', 0],
    ['explicit_smoke_50', 'obs_pierce_natural', 0],
    ['invisible', 'obs_pierce_natural', 50],
    ['blur_20', 'obs_pierce_natural', 20],
    ['displacement_50', 'obs_pierce_natural', 50],
    ['magic_fog_50', 'obs_pierce_natural', 50],

    // Target-side: Glitterdust (invisibility only)
    ['invisible', 'tgt_glitterdust', 0],
    ['blur_20', 'tgt_glitterdust', 20],
    ['displacement_50', 'tgt_glitterdust', 50],
    ['natural_darkness', 'tgt_glitterdust', 50],
    ['magical_darkness', 'tgt_glitterdust', 50],
    ['fog_cloud_50', 'tgt_glitterdust', 50],

    // Target-side: Faerie Fire (invis + magical concealment + natural darkness; NOT magical darkness/fog/foliage)
    ['invisible', 'tgt_faerie_fire', 0],
    ['blur_20', 'tgt_faerie_fire', 0],
    ['displacement_50', 'tgt_faerie_fire', 0],
    ['natural_darkness', 'tgt_faerie_fire', 0],
    ['magical_darkness', 'tgt_faerie_fire', 50],
    ['fog_cloud_50', 'tgt_faerie_fire', 50],
    ['dense_foliage_50', 'tgt_faerie_fire', 50],

    // Target-side: Dusted (reduces invisibility 50 -> 20 only)
    ['invisible', 'tgt_dusted', 20],
    ['displacement_50', 'tgt_dusted', 50],
    ['fog_cloud_50', 'tgt_dusted', 50]
  ];

  it.each(MATRIX_CASES)('channel=%s with modifier=%s -> visualConcealment=%d%%', (channel, modifier, expectedPct) => {
    const fx = createPairFixture();
    const withChannel = applyChannel(fx, channel);
    const finalState = applyModifier(withChannel, fx, modifier);
    const res = resolveActorCombatConcealment({
      state: finalState,
      observerId: fx.observerId,
      targetId: fx.targetId
    });
    expect(res.visualConcealmentPercent).toBe(expectedPct);
  });

  it('enforces origin-vs-target asymmetry and range cutoffs for True Seeing (120 ft) and Blindsight (30 ft)', () => {
    const fx = createPairFixture(OBSERVER_X + 2, OBSERVER_Y);
    // Observer buffs cast on the TARGET must NEVER expose the target to the Observer
    let targetBuffed = addCondition(fx.state, fx.targetId, 'invisible');
    targetBuffed = castLive(targetBuffed, fx.targetId, { x: OBSERVER_X + 2, y: OBSERVER_Y, z: 0 }, 'see_invisibility');
    targetBuffed = castLive(targetBuffed, fx.targetId, { x: OBSERVER_X + 2, y: OBSERVER_Y, z: 0 }, 'true_seeing');
    expect(
      resolveActorCombatConcealment({ state: targetBuffed, observerId: fx.observerId, targetId: fx.targetId })
        .visualConcealmentPercent
    ).toBe(50);

    // True Seeing cutoff: 120 ft (24 tiles) pierces, 125 ft (25 tiles) does NOT
    let tsRange = addCondition(fx.state, fx.targetId, 'invisible');
    tsRange = castLive(tsRange, fx.observerId, { x: OBSERVER_X, y: OBSERVER_Y, z: 0 }, 'true_seeing');
    tsRange = setActorPos(tsRange, fx.targetId, OBSERVER_X + 24, OBSERVER_Y);
    expect(
      resolveActorCombatConcealment({ state: tsRange, observerId: fx.observerId, targetId: fx.targetId })
        .visualConcealmentPercent
    ).toBe(0);
    tsRange = setActorPos(tsRange, fx.targetId, OBSERVER_X + 25, OBSERVER_Y);
    expect(
      resolveActorCombatConcealment({ state: tsRange, observerId: fx.observerId, targetId: fx.targetId })
        .visualConcealmentPercent
    ).toBe(50);

    // Blindsight cutoff: 30 ft (6 tiles) pierces, 35 ft (7 tiles) does NOT
    let bsRange = addCondition(fx.state, fx.observerId, 'blinded');
    bsRange = castLive(bsRange, fx.observerId, { x: OBSERVER_X, y: OBSERVER_Y, z: 0 }, 'blindsight');
    bsRange = setActorPos(bsRange, fx.targetId, OBSERVER_X + 6, OBSERVER_Y);
    expect(
      resolveActorCombatConcealment({ state: bsRange, observerId: fx.observerId, targetId: fx.targetId })
        .visualConcealmentPercent
    ).toBe(0);
    bsRange = setActorPos(bsRange, fx.targetId, OBSERVER_X + 7, OBSERVER_Y);
    expect(
      resolveActorCombatConcealment({ state: bsRange, observerId: fx.observerId, targetId: fx.targetId })
        .visualConcealmentPercent
    ).toBe(50);

    // Deprecated alias invisibilityConcealmentNegated remains honored on evaluateConcealmentAndSenses
    const aliasRes = evaluateConcealmentAndSenses(
      'bright',
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      {
        lowLightVision: false,
        darkvisionRangeFt: 0,
        blindsenseRangeFt: 0,
        blindsightRangeFt: 0,
        tremorsenseRangeFt: 0,
        scentRangeFt: 0
      },
      { targetInvisible: true, invisibilityConcealmentNegated: true }
    );
    expect(aliasRes.missChancePercent).toBe(0);
  });

  it('stacks multiple channels by max (never sum) and traces intervening fog/foliage tiles along the ray', () => {
    const fx = createPairFixture(OBSERVER_X + 4, OBSERVER_Y); // clear tile at (9,5), observer at (5,5)
    // Stack Invisible (50%) + Blur (20%) on target
    let stacked = addCondition(fx.state, fx.targetId, 'invisible');
    stacked = castLive(stacked, fx.targetId, { x: OBSERVER_X + 4, y: OBSERVER_Y, z: 0 }, 'blur');
    // See Invisibility clears Invisible, leaving Blur (20%)
    const withSi = castLive(stacked, fx.observerId, { x: OBSERVER_X, y: OBSERVER_Y, z: 0 }, 'see_invisibility');
    expect(
      resolveActorCombatConcealment({ state: withSi, observerId: fx.observerId, targetId: fx.targetId })
        .visualConcealmentPercent
    ).toBe(20);

    // Add intervening dense foliage ONLY at midpoint (7,5); both actors remain on clear floor
    let rayState = setTile(withSi, OBSERVER_X + 2, OBSERVER_Y, TILE_DENSE_FOLIAGE);
    expect(
      resolveActorCombatConcealment({ state: rayState, observerId: fx.observerId, targetId: fx.targetId })
        .visualConcealmentPercent
    ).toBe(50);

    // True Seeing clears Invisible + Blur, still blocked by intervening dense foliage (50%)
    const rayWithTs = castLive(rayState, fx.observerId, { x: OBSERVER_X, y: OBSERVER_Y, z: 0 }, 'true_seeing');
    expect(
      resolveActorCombatConcealment({ state: rayWithTs, observerId: fx.observerId, targetId: fx.targetId })
        .visualConcealmentPercent
    ).toBe(50);

    // pierce_natural_concealment clears intervening foliage, leaving Blur (20%) behind See Invisibility
    const withPierceNat = equipCustomItem(rayState, fx.observerId, ITEM_PIERCE_NATURAL_ID);
    expect(
      resolveActorCombatConcealment({ state: withPierceNat, observerId: fx.observerId, targetId: fx.targetId })
        .visualConcealmentPercent
    ).toBe(20);
  });

  it('preserves Blinded 50% miss chance while distinguishing extra pinpoint senses (Blindsense, Tremorsense, Scent)', () => {
    const fx = createPairFixture(OBSERVER_X + 1, OBSERVER_Y);
    const blindBase = addCondition(fx.state, fx.observerId, 'blinded');

    // No extra sense -> not visible, not pinpointed, 50% miss, blocks AoO
    const noSense = resolveActorCombatConcealment({
      state: blindBase,
      observerId: fx.observerId,
      targetId: fx.targetId
    });
    expect(noSense).toEqual({
      visualConcealmentPercent: 50,
      nonVisualMissChancePercent: 0,
      visible: false,
      pinpointed: false,
      blocksAoO: true
    });

    // Blindsense 30 ft: pinpointed in range, not beyond range; still 50% miss and blocks AoO
    const withBs = setActorSenses(blindBase, fx.observerId, { blindsenseRangeFt: 30 });
    const bsIn = resolveActorCombatConcealment({ state: withBs, observerId: fx.observerId, targetId: fx.targetId });
    expect(bsIn.pinpointed).toBe(true);
    expect(bsIn.visible).toBe(false);
    expect(bsIn.visualConcealmentPercent).toBe(50);
    expect(bsIn.blocksAoO).toBe(true);
    const bsOut = resolveActorCombatConcealment({
      state: setActorPos(withBs, fx.targetId, OBSERVER_X + 7, OBSERVER_Y),
      observerId: fx.observerId,
      targetId: fx.targetId
    });
    expect(bsOut.pinpointed).toBe(false);

    // Tremorsense 30 ft: pinpoints grounded target, NOT airborne target
    const withTs = setActorSenses(blindBase, fx.observerId, { tremorsenseRangeFt: 30 });
    expect(
      resolveActorCombatConcealment({
        state: withTs,
        observerId: fx.observerId,
        targetId: fx.targetId,
        targetGrounded: true
      }).pinpointed
    ).toBe(true);
    expect(
      resolveActorCombatConcealment({
        state: withTs,
        observerId: fx.observerId,
        targetId: fx.targetId,
        targetGrounded: false
      }).pinpointed
    ).toBe(false);

    // Scent 30 ft: pinpoints only within 5 ft (adjacent), NOT at 15 ft
    const withScent = setActorSenses(blindBase, fx.observerId, { scentRangeFt: 30 });
    expect(
      resolveActorCombatConcealment({ state: withScent, observerId: fx.observerId, targetId: fx.targetId }).pinpointed
    ).toBe(true);
    expect(
      resolveActorCombatConcealment({
        state: setActorPos(withScent, fx.targetId, OBSERVER_X + 3, OBSERVER_Y),
        observerId: fx.observerId,
        targetId: fx.targetId
      }).pinpointed
    ).toBe(false);

    // Averting gaze bumps concealment to 50% even on a clear bright tile
    expect(
      resolveActorCombatConcealment({
        state: fx.state,
        observerId: fx.observerId,
        targetId: fx.targetId,
        observerAvertingGaze: true
      }).visualConcealmentPercent
    ).toBe(50);
  });

  it('routes melee, ranged, spell-strike, ghost_touch, Blind-Fight, and stealth through the orthogonal SPOC', () => {
    const fx = createPairFixture(OBSERVER_X + 1, OBSERVER_Y);
    const sys = getDnD35SystemContent(fx.state.campaign)!;

    // 1. Live melee pre-attack context sees Blinded 50% vs non-blinded 0%
    const callPreAttack = (
      s: GameState,
      attackerId: EntityId,
      defenderId: EntityId,
      attackEffectTags?: ReadonlyArray<string>
    ) => {
      const atkEval = evaluateDnD35eEntityDAG(s, attackerId)!;
      const defEval = evaluateDnD35eEntityDAG(s, defenderId)!;
      const strike = atkEval.attackRoutine.strikes[0]!;
      return resolveStrikePreAttackContext(
        s,
        attackerId,
        defenderId,
        strike,
        0,
        atkEval.attackRoutine.strikes.length,
        atkEval.dndData,
        defEval.dndData,
        atkEval.selfTags,
        defEval.selfTags,
        atkEval,
        defEval,
        false,
        attackEffectTags
      );
    };
    const blindMeleeState = addCondition(fx.state, fx.observerId, 'blinded');
    expect(callPreAttack(blindMeleeState, fx.observerId, fx.targetId).concealmentMissChance).toBe(50);
    expect(callPreAttack(fx.state, fx.observerId, fx.targetId).concealmentMissChance).toBe(0);

    // 2. Live Shadow + equipped Ghost Touch Longsword +1 bypasses nonVisualMissChancePercent in melee
    const shadowSpawn = spawnSummonedRaceActor({
      state: fx.state,
      raceDef: sys.races['shadow']!,
      x: OBSERVER_X + 1,
      y: OBSERVER_Y,
      factionId: 'monsters'
    });
    const baseShadowPre = callPreAttack(shadowSpawn.state, fx.observerId, shadowSpawn.entityId);
    expect(baseShadowPre.nonVisualMissChance).toBe(50);
    expect(baseShadowPre.concealmentMissChance).toBe(0);

    const [withGtSword, gtSwordId] = spawnItem(shadowSpawn.state, 'ghost_touch_longsword_plus1', 0, 0);
    const gtEquipped = addComponent(withGtSword, fx.observerId, {
      type: ComponentType.Equipment,
      slots: [{ id: 'main_1', slotType: 'main_hand', equippedItem: gtSwordId }]
    });
    const gtPre = callPreAttack(gtEquipped, fx.observerId, shadowSpawn.entityId, ['ghost_touch']);
    expect(gtPre.nonVisualMissChance).toBe(0);

    // 3. canRerollNonVisualMissChance allows rerolling non-visual misses while plain Blind-Fight does NOT
    const withoutNonVisualReroll = resolveAttackRoll({
      attackBonus: 20,
      targetAC: 10,
      weaponDice: '1d8',
      strModifier: 2,
      handedness: 'one_handed',
      flatDamageBonus: 0,
      critThreatMin: 20,
      critMultiplier: 2,
      hasBlindFight: true,
      concealmentMissChancePercent: 0,
      nonVisualMissChancePercent: 100,
      forcedD20: 15
    });
    expect(withoutNonVisualReroll.missedDueToNonVisual).toBe(true);
    expect(withoutNonVisualReroll.hit).toBe(false);

    // 4. Ranged attack through physical fog vs. magical visual fog with True Seeing
    let tsRanged = castLive(fx.state, fx.observerId, { x: OBSERVER_X, y: OBSERVER_Y, z: 0 }, 'true_seeing');
    tsRanged = setActorPos(tsRanged, fx.targetId, OBSERVER_X + 2, OBSERVER_Y);
    const physFogRanged = resolveDnD35eRangedAttack(
      castLive(tsRanged, fx.observerId, { x: OBSERVER_X + 1, y: OBSERVER_Y, z: 0 }, 'fog_cloud'),
      fx.observerId,
      fx.targetId,
      {
        distanceFt: 10,
        rangeIncrementFt: 100,
        weaponCategory: 'projectile',
        weaponDice: '1d8',
        damageType: 'piercing',
        forcedAttackRoll: 20
      }
    );
    expect(physFogRanged.effectiveConcealmentPercent).toBe(50);

    const magicFogRanged = resolveDnD35eRangedAttack(
      placeField(tsRanged, OBSERVER_X + 1, OBSERVER_Y, 10, {
        fieldType: 'illusory_mist',
        duration: 10,
        obscurementProfile: {
          kind: 'magical_visual',
          closeRangeFt: 5,
          closeRangeConcealmentPercent: 20,
          distantConcealmentPercent: 50
        }
      }),
      fx.observerId,
      fx.targetId,
      {
        distanceFt: 10,
        rangeIncrementFt: 100,
        weaponCategory: 'projectile',
        weaponDice: '1d8',
        damageType: 'piercing',
        forcedAttackRoll: 20
      }
    );
    expect(magicFogRanged.effectiveConcealmentPercent).toBe(0);

    // 5. Iterative spell-strike honors visual and non-visual miss channels independently
    const spellStrikeMiss = resolveIterativeSpellStrike({
      descriptor: {
        dice: '1d8',
        damageType: 'piercing',
        touchAttack: true,
        useIterativeBab: false,
        allowsSpellResistanceOnFirstHit: false,
        critProfileSource: 'default'
      },
      totalBab: 5,
      castingAbilityModifier: 4,
      casterLevel: 5,
      targetFullAC: 10,
      targetTouchAC: 10,
      targetConcealmentPercent: 0,
      targetNonVisualMissChancePercent: 100,
      forcedAttackRolls: [20]
    });
    expect(spellStrikeMiss.totalDamage).toBe(0);
    expect(spellStrikeMiss.strikes[0]?.missedDueToNonVisual).toBe(true);

    // 6. Stealth honours physical foliage vs. pierced magical concealment vs. Blinded observer
    const stealthBase = setActorPos(fx.state, fx.targetId, OBSERVER_X + 2, OBSERVER_Y);
    const tsStealth = castLive(stealthBase, fx.observerId, { x: OBSERVER_X, y: OBSERVER_Y, z: 0 }, 'true_seeing');
    const dispStealth = castLive(tsStealth, fx.targetId, { x: OBSERVER_X + 2, y: OBSERVER_Y, z: 0 }, 'displacement');
    expect(canActorEnterStealth(dispStealth, fx.targetId).allowed).toBe(false);

    const foliageStealth = setTile(tsStealth, OBSERVER_X + 2, OBSERVER_Y, TILE_DENSE_FOLIAGE);
    expect(canActorEnterStealth(foliageStealth, fx.targetId).allowed).toBe(true);

    const blindObserverStealth = addCondition(stealthBase, fx.observerId, 'blinded');
    expect(canActorEnterStealth(blindObserverStealth, fx.targetId).allowed).toBe(true);
    const detectedByBlind = evaluateStealthDetection(blindObserverStealth, fx.targetId, {
      forcedObserverSpotD20: { [String(fx.observerId)]: 20 }
    });
    expect(detectedByBlind.broken).toBe(false);

    // Verify self-tag constant alignment on the custom rule-override item DAG
    const pierceEval = evaluateDnD35eEntityDAG(
      equipCustomItem(fx.state, fx.observerId, ITEM_PIERCE_MAGICAL_ID),
      fx.observerId
    )!;
    expect(pierceEval.ruleOverrides.some((r) => r.ruleKey === DND35E_RULE_KEY.PierceMagicalConcealment)).toBe(true);
    expect(DND35E_TRAIT_TAG.TrueSeeing).toBe('trait:true_seeing');
  });
});
