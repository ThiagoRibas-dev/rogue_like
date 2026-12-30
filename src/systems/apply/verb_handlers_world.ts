/**
 * @file World, religion, construction, workshop, farming, and husbandry verb descriptors (`M254f.1`).
 */

import type { Verb } from '../../constants/verbs.constants.ts';
import { getComponent, isPlayerEntity } from '../../core/ecs/ecs_core.ts';
import { getTileDefAt } from '../../map/map_accessor.ts';
import {
  ComponentType,
  type LaborProfileComponent,
  type PositionComponent,
  type ReligionComponent
} from '../../types/components.types.ts';
import type { SubTargetCandidateDTO } from '../../types/game-state.types.ts';
import { constructTerrainTile, mineTerrainTile } from '../construction.system.ts';
import { canHarvestCorpseEntity, harvestCorpseEntity } from '../corpse.system.ts';
import { reportActorActionBlocked } from '../feedback.system.ts';
import { formatDesignationKey } from '../labor/designation.system.ts';
import {
  executeFarmingVerb,
  FARMING_VERBS,
  getValidFarmingVerbsForTile,
  type FarmingVerb
} from '../labor/farming.system.ts';
import {
  executeHusbandryVerb,
  getValidHusbandryVerbsForEntity,
  HUSBANDRY_VERBS,
  type HusbandryVerb
} from '../labor/pasture.system.ts';
import { advanceWorkshopBillWork } from '../labor/workshop.system.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import {
  isAltarOrShrineEntity,
  offerAtAltarOrShrine,
  prayAtAltarOrShrine,
  previewAltarOfferingAffinity,
  resolveAltarDeityId,
  resolveDeityDefinition
} from '../religion.system.ts';
import { getGiftableInventoryItems } from '../social/social_action_executor.ts';
import { isCustomYieldVerbOnTarget } from './interaction_reach.ts';
import {
  buildApplyResolvedEvent,
  emitInteractQuestEventIfApplicable,
  type VerbHandlerDescriptor
} from './verb_handler.types.ts';

/** Ordered descriptors for world, religion, construction, workshop, farming, and husbandry verbs. */
export const WORLD_VERB_HANDLERS: ReadonlyArray<VerbHandlerDescriptor> = [
  {
    id: 'harvest',
    verbs: ['harvest'],
    requiresReach: true,
    matches: (_state, intent) => intent.verb === 'harvest' && intent.target.type === 'entity',
    collectValidVerbs: ({ state, target }) =>
      target.type === 'entity' && canHarvestCorpseEntity(state, target.entityId) ? ['harvest'] : [],
    execute: (state, intent) => {
      if (intent.target.type !== 'entity') return null;
      const harvestRes = harvestCorpseEntity(state, intent.entityId, intent.target.entityId);
      if (!harvestRes.success) return { state: harvestRes.state, success: false };
      return {
        state: emitInteractQuestEventIfApplicable(harvestRes.state, intent),
        success: true,
        events: [buildApplyResolvedEvent(intent)]
      };
    }
  },
  {
    id: 'pray',
    verbs: ['pray'],
    requiresReach: true,
    matches: (_state, intent) => intent.verb === 'pray' && intent.target.type === 'entity',
    collectValidVerbs: ({ state, target }) =>
      target.type === 'entity' && isAltarOrShrineEntity(state, target.entityId) ? ['pray'] : [],
    execute: (state, intent) => {
      if (intent.target.type !== 'entity') return null;
      const prayRes = prayAtAltarOrShrine(state, intent.entityId, intent.target.entityId);
      if (!prayRes.success) return { state: prayRes.state, success: false };
      return {
        state: emitInteractQuestEventIfApplicable(prayRes.state, intent),
        success: true,
        events: [buildApplyResolvedEvent(intent)]
      };
    }
  },
  {
    id: 'offer',
    verbs: ['offer'],
    requiresReach: true,
    matches: (_state, intent) => intent.verb === 'offer' && intent.target.type === 'entity',
    collectValidVerbs: ({ state, target }) =>
      target.type === 'entity' && isAltarOrShrineEntity(state, target.entityId) ? ['offer'] : [],
    execute: (state, intent) => {
      if (intent.target.type !== 'entity') return null;
      const altarEntityId = intent.target.entityId;
      if (intent.toolEntityId !== undefined) {
        const offerRes = offerAtAltarOrShrine(state, intent.entityId, altarEntityId, intent.toolEntityId);
        if (!offerRes.success) return { state: offerRes.state, success: false };
        return {
          state: emitInteractQuestEventIfApplicable(offerRes.state, intent),
          success: true,
          events: [buildApplyResolvedEvent(intent)]
        };
      }

      const offerableItems = getGiftableInventoryItems(state, intent.entityId);
      if (offerableItems.length === 0) {
        const msg = 'You have no unequipped items in your pack to offer.';
        return {
          state: isPlayerEntity(state, intent.entityId)
            ? reportActorActionBlocked(state, intent.entityId, {
                headText: 'No Offering',
                logMessage: msg,
                logCategory: MessageLogCategory.System
              })
            : addMessage(state, msg, MessageLogCategory.System),
          success: false
        };
      }

      const actorRel = getComponent(state, intent.entityId, ComponentType.Religion) as ReligionComponent | undefined;
      const altarDeityId = resolveAltarDeityId(state, altarEntityId);
      const evaluatingDeityId = actorRel?.deityOrPatronId ?? altarDeityId;
      const deityName = resolveDeityDefinition(state, evaluatingDeityId)?.name ?? evaluatingDeityId ?? ' the Altar';

      if (!isPlayerEntity(state, intent.entityId)) {
        const firstId = offerableItems[0]!.itemEntityId;
        const offerRes = offerAtAltarOrShrine(state, intent.entityId, altarEntityId, firstId);
        return { state: offerRes.state, success: offerRes.success };
      }

      const altarPos = (getComponent(state, altarEntityId, ComponentType.Position) as PositionComponent | undefined) ??
        (getComponent(state, intent.entityId, ComponentType.Position) as PositionComponent | undefined) ?? {
          type: ComponentType.Position,
          x: 0,
          y: 0,
          z: 0
        };

      const candidates: SubTargetCandidateDTO[] = offerableItems.map((item) => {
        const preview = previewAltarOfferingAffinity(state, evaluatingDeityId, item.itemEntityId);
        const hintLabel =
          preview.tier === 'disliked'
            ? 'Displeasing'
            : preview.tier === 'abhorred'
              ? 'Abhorred Taboo!'
              : !preview.accepted
                ? 'Ignored'
                : preview.tier === 'sacred'
                  ? 'Sacred Tribute'
                  : preview.tier === 'loved'
                    ? 'Favored Offering'
                    : preview.tier === 'liked'
                      ? 'Pleasing Offering'
                      : 'Accepted';
        return {
          subTargetId: `item:${item.itemEntityId}`,
          ref: { kind: 'item' as const, itemEntityId: item.itemEntityId },
          label: item.displayName,
          categoryLabel: hintLabel,
          isEquippedOrNatural: false
        };
      });

      return {
        state: {
          ...state,
          pendingSubTargetSelection: {
            actorId: intent.entityId,
            targetEntityId: altarEntityId,
            targetPos: { x: altarPos.x, y: altarPos.y, ...(altarPos.z !== undefined ? { z: altarPos.z } : {}) },
            promptTitle: `Select Offering for ${deityName}`,
            context: { verb: 'offer' },
            candidates
          }
        },
        success: false
      };
    }
  },
  {
    id: 'mine_chop',
    verbs: ['mine', 'chop'],
    requiresReach: true,
    matches: (_state, intent) => (intent.verb === 'mine' || intent.verb === 'chop') && intent.target.type === 'tile',
    collectValidVerbs: ({ state, target }) => {
      if (target.type !== 'tile') return [];
      const tileDef = getTileDefAt(state, target.x, target.y, target.z ?? 0);
      if (!tileDef) return [];
      const out: Verb[] = [];
      if (tileDef.mineable === true || tileDef.tags?.includes('mineable')) out.push('mine');
      if (tileDef.tags?.includes('tree') || tileDef.tags?.includes('chop')) out.push('chop');
      return out;
    },
    execute: (state, intent) => {
      if (intent.target.type !== 'tile') return null;
      const mineRes = mineTerrainTile(
        state,
        intent.entityId,
        intent.target.x,
        intent.target.y,
        intent.target.z ?? 0,
        intent.toolEntityId
      );
      return mineRes.success
        ? { state: mineRes.state, success: true, events: [buildApplyResolvedEvent(intent)] }
        : { state: mineRes.state, success: false };
    }
  },
  {
    id: 'build',
    verbs: ['build'],
    requiresReach: true,
    matches: (_state, intent) => intent.verb === 'build' && intent.target.type === 'tile',
    collectValidVerbs: ({ state, target }) => {
      if (target.type !== 'tile') return [];
      const key = formatDesignationKey(state.currentAreaId, target.x, target.y, target.z ?? 0);
      return state.colonyState?.designations[key] !== undefined ? ['build'] : [];
    },
    execute: (state, intent) => {
      if (intent.target.type !== 'tile') return null;
      const targetZ = intent.target.z ?? 0;
      const desig =
        state.colonyState?.designations[
          formatDesignationKey(state.currentAreaId, intent.target.x, intent.target.y, targetZ)
        ];
      const buildRes = constructTerrainTile(
        state,
        intent.entityId,
        intent.target.x,
        intent.target.y,
        targetZ,
        desig?.blueprintId,
        intent.toolEntityId
      );
      return buildRes.success
        ? { state: buildRes.state, success: true, events: [buildApplyResolvedEvent(intent)] }
        : { state: buildRes.state, success: false };
    }
  },
  {
    id: 'craft',
    verbs: ['craft'],
    requiresReach: true,
    matches: (_state, intent) => intent.verb === 'craft' && intent.target.type === 'entity',
    collectValidVerbs: ({ state, target }) =>
      target.type === 'entity' && state.colonyState?.workshops[String(target.entityId)] !== undefined ? ['craft'] : [],
    execute: (state, intent) => {
      if (intent.target.type !== 'entity') return null;
      const profile = getComponent(state, intent.entityId, ComponentType.LaborProfile) as
        LaborProfileComponent | undefined;
      const reservedBillId =
        profile?.activeJob?.workshopEntityId === intent.target.entityId ? profile.activeJob.billId : undefined;
      const craftRes = advanceWorkshopBillWork(state, intent.entityId, intent.target.entityId, reservedBillId);
      return craftRes.progressed
        ? { state: craftRes.state, success: true, events: [buildApplyResolvedEvent(intent)] }
        : { state: craftRes.state, success: false };
    }
  },
  {
    id: 'farming',
    verbs: Array.from(FARMING_VERBS),
    requiresReach: true,
    matches: (state, intent) =>
      intent.target.type === 'tile' &&
      (FARMING_VERBS.has(intent.verb) || state.campaign.farmingVerbs?.[intent.verb] !== undefined),
    collectValidVerbs: ({ state, sourceEntityId, target, toolEntityId }) =>
      target.type === 'tile'
        ? getValidFarmingVerbsForTile(
            state,
            sourceEntityId,
            { x: target.x, y: target.y, z: target.z ?? 0 },
            toolEntityId
          )
        : [],
    execute: (state, intent) => {
      if (intent.target.type !== 'tile') return null;
      const farmRes = executeFarmingVerb(
        state,
        intent.entityId,
        intent.verb as FarmingVerb,
        { x: intent.target.x, y: intent.target.y, z: intent.target.z ?? 0 },
        { ...(intent.toolEntityId !== undefined ? { toolEntityId: intent.toolEntityId } : {}) }
      );
      return farmRes.success
        ? { state: farmRes.state, success: true, events: [buildApplyResolvedEvent(intent)] }
        : { state: farmRes.state, success: false };
    }
  },
  {
    id: 'husbandry',
    verbs: Array.from(HUSBANDRY_VERBS),
    requiresReach: true,
    matches: (state, intent) =>
      intent.target.type === 'entity' &&
      (HUSBANDRY_VERBS.has(intent.verb) ||
        state.campaign.husbandryVerbs?.[intent.verb] !== undefined ||
        isCustomYieldVerbOnTarget(state, intent.target, intent.verb)),
    collectValidVerbs: ({ state, sourceEntityId, target, toolEntityId }) =>
      target.type === 'entity'
        ? getValidHusbandryVerbsForEntity(state, sourceEntityId, target.entityId, toolEntityId)
        : [],
    execute: (state, intent) => {
      if (intent.target.type !== 'entity') return null;
      const husbRes = executeHusbandryVerb(
        state,
        intent.entityId,
        intent.verb as HusbandryVerb,
        intent.target.entityId,
        intent.toolEntityId
      );
      return husbRes.success
        ? { state: husbRes.state, success: true, events: [buildApplyResolvedEvent(intent)] }
        : { state: husbRes.state, success: false };
    }
  }
];
