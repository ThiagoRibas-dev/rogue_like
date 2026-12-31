import { CAUSE_OF_DEATH_OLD_AGE } from '../constants/lifecycle.constants.ts';
import { DEFAULT_DEFEAT_ENDING_ID } from '../constants/ending.constants.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import { UIMode } from '../types/game-state.types.ts';
import { GameEventType, type GameEvent } from '../types/events.types.ts';
import {
  type ActorVitalityState,
  ComponentType,
  type DeathComponent,
  type EquipmentComponent,
  type FighterComponent,
  type InventoryComponent,
  type ItemComponent,
  type PositionComponent,
  type ShopComponent,
  type TagsComponent,
  type TemplateComponent,
  type NemesisComponent,
  type SchemeComponent,
  type AgreementComponent
} from '../types/components.types.ts';
import {
  getComponent,
  removeComponent,
  removeEntity,
  addComponent,
  getPlayerEntityId,
  isPlayerEntity
} from '../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../core/ecs/ecs_display.ts';
import { spawnItem } from '../core/ecs/ecs_item_promoter.ts';
import {
  decomposeToCoins,
  formatCurrency,
  getEntityCurrencyBalance,
  resolveCurrencyConfig,
  resolveCurrencyItemDefinition,
  toBaseUnits
} from './currency.system.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import { removeActor, addActor } from '../core/scheduler.ts';
import { deleteSave } from '../core/save.ts';
import { processQuestEvent } from './quest.system.ts';
import { evaluateCheatDeath } from './nemesis.system.ts';
import { processReputationOnKill } from './reputation.system.ts';
import { rng } from '../core/rng.ts';
import { getEntityBarks } from './nemesis.system.ts';
import { getActiveRuleset } from '../rulesets/registry.ts';
import { spawnCorpseForSlainEntity } from './corpse.system.ts';
import {
  archiveDeceasedActor,
  resolveActorDeathDisposition,
  shouldArchiveDeceasedActor
} from './deceased_archive.system.ts';
import { evaluateCampaignEndConditions } from './ending/end_condition.system.ts';
import { listEligibleSuccessors } from './ending/succession.system.ts';
import { releaseAllWorkerReservations } from './labor/job_blackboard.ts';
import { syncActorAuraAnchoredStatuses } from './status/status_aura_anchor.ts';
import { pruneDeadActorFromColonyRoles } from './labor/settlement.system.ts';
import { recordCohortMemberDeath } from './macro/population_bridge.ts';
import { pruneDeadActorFromHouseholds } from './social/household.system.ts';
import { recordSocialTargetDeath } from './social/social_graph.system.ts';
import { isEntityPendingReformation } from './reformation.system.ts';

/**
 * Removes non-positioned inventory orphans and unpositioned merchant stock entities when an entity dies.
 */
function cleanupDeadEntityOrphans(state: GameState, entityId: EntityId): GameState {
  let nextState = state;
  const inv = getComponent(nextState, entityId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (inv) {
    for (const itemId of inv.items) {
      if (!getComponent(nextState, itemId, ComponentType.Position)) {
        nextState = removeEntity(nextState, itemId);
      }
    }
  }
  const shop = getComponent(nextState, entityId, ComponentType.Shop) as ShopComponent | undefined;
  if (shop) {
    for (const stockItemId of shop.inventory) {
      if (!getComponent(nextState, stockItemId, ComponentType.Position)) {
        nextState = removeEntity(nextState, stockItemId);
      }
    }
  }
  return nextState;
}

/**
 * Helper to grant XP to an entity and handle level ups by delegating to the
 * active ruleset cartridge (`getActiveRuleset(state).grantActorXp`).
 *
 * @param state The current GameState.
 * @param entityId The recipient EntityId.
 * @param amount The XP amount to award.
 * @returns The updated GameState.
 */
export function grantXp(state: GameState, entityId: EntityId, amount: number): GameState {
  return getActiveRuleset(state).grantActorXp(state, entityId, amount);
}

/**
 * Processes all entities that have a DeathComponent.
 * Removes them from the world, emits death messages, grants XP, and handles Game Over for the player.
 */
export function processDeathSystem(state: GameState): GameState {
  let nextState = state;

  // We copy the entities array because removing entities mutates the array
  // Wait, removeEntity returns a new state object, but state.entities is iterated.
  // It's safer to iterate a copy of the entities array
  const entities = [...nextState.entities];

  for (const entityId of entities) {
    const deathComp = getComponent(nextState, entityId, ComponentType.Death) as DeathComponent | undefined;
    if (!deathComp) continue;

    const isPlayer = isPlayerEntity(nextState, entityId);
    if (isEntityPendingReformation(nextState, entityId, 'self_reformation')) {
      nextState = removeComponent(nextState, entityId, ComponentType.Death);
      removeActor(entityId);
      continue;
    }
    const fighter = getComponent(nextState, entityId, ComponentType.Fighter);

    const name = resolveEntityDisplayName(nextState, entityId, 'Someone');

    nextState = addMessage(nextState, `${name} dies!`, MessageLogCategory.CombatDeath);

    const tagsComponent = getComponent(nextState, entityId, ComponentType.Tags) as TagsComponent | undefined;
    const tags = tagsComponent ? tagsComponent.tags : [];
    const resolvedKillerId = deathComp.killerId ?? deathComp.interaction?.originatorEntityId;
    const resolvedCauseOfDeath = deathComp.causeOfDeath ?? 'slain';
    const resolvedXpGranted =
      !isPlayer && resolvedKillerId !== undefined
        ? (getActiveRuleset(nextState).resolveKillXpReward?.(nextState, resolvedKillerId, entityId) ??
          fighter?.xpGiven ??
          0)
        : 0;

    nextState = {
      ...nextState,
      events: [
        ...nextState.events,
        {
          type: GameEventType.EntityDied,
          victimId: entityId,
          ...(resolvedKillerId !== undefined ? { killerId: resolvedKillerId } : {}),
          causeOfDeath: resolvedCauseOfDeath,
          ...(resolvedXpGranted > 0 ? { xpGranted: resolvedXpGranted } : {}),
          ...(deathComp.interaction !== undefined ? { interaction: deathComp.interaction } : {}),
          tags
        }
      ]
    };

    if (isPlayer) {
      const gameOverMsg =
        deathComp.causeOfDeath === CAUSE_OF_DEATH_OLD_AGE
          ? 'Game Over! You have passed away of old age.'
          : deathComp.causeOfDeath
            ? `Game Over! You have been killed by a ${deathComp.causeOfDeath}.`
            : 'Game Over! You have been slain.';
      nextState = addMessage(nextState, gameOverMsg, MessageLogCategory.CombatDeath);

      if (resolvedKillerId !== undefined) {
        const killerNemesis = getComponent(nextState, resolvedKillerId, ComponentType.Nemesis) as
          NemesisComponent | undefined;
        if (killerNemesis) {
          const barks = getEntityBarks(nextState, resolvedKillerId, 'victory_taunt');
          if (barks.length > 0) {
            const bark = rng.getItem(barks);
            if (bark) {
              const killerName = resolveEntityDisplayName(nextState, resolvedKillerId, 'Someone');
              nextState = addMessage(nextState, `${killerName} taunts: "${bark}"`, MessageLogCategory.Flavor);
            }
          }
        }
      }

      const allowHeirContinuation = nextState.campaign.rules.lifeSim?.allowHeirContinuation === true;
      const evaluatedDefeat = evaluateCampaignEndConditions(nextState, 'defeat');
      const matchedDefeatEnding = evaluatedDefeat.activeCampaignEnding !== undefined;

      if (allowHeirContinuation || matchedDefeatEnding) {
        const successors = allowHeirContinuation ? listEligibleSuccessors(nextState, entityId) : [];
        if (matchedDefeatEnding) {
          nextState = evaluatedDefeat;
        } else {
          nextState = {
            ...nextState,
            activeCampaignEnding: {
              endConditionId: DEFAULT_DEFEAT_ENDING_ID,
              kind: 'defeat',
              triggeredTurn: nextState.globalTurn || 0,
              protagonistEntityId: entityId
            },
            isGameOver: true,
            uiMode: UIMode.CampaignEnding
          };
        }
        nextState = pruneDeadActorFromHouseholds(nextState, entityId);
        if (successors.length === 0) {
          deleteSave();
        }
      } else {
        nextState = pruneDeadActorFromHouseholds(nextState, entityId);
        nextState = { ...nextState, isGameOver: true, uiMode: UIMode.GameOver };
        deleteSave(); // Enforce permadeath
      }
    } else {
      // Check for cheat death before removing entity
      const cheatResult = evaluateCheatDeath(nextState, entityId, resolvedKillerId);
      if (cheatResult.shouldCheatDeath) {
        nextState = cheatResult.state;
        continue; // Entity moves to limbo; do not remove completely or drop loot yet
      }

      const deathDisposition = resolveActorDeathDisposition(
        nextState,
        entityId,
        resolvedKillerId,
        deathComp.causeOfDeath
      );
      if (deathDisposition.deathMessage) {
        nextState = addMessage(nextState, deathDisposition.deathMessage, MessageLogCategory.CombatDeath);
      }

      if (resolvedKillerId !== undefined) {
        nextState = processReputationOnKill(nextState, entityId, resolvedKillerId);
      }

      // If this entity was a nemesis and died permanently, clean up its hierarchy slot and record the vacancy
      const nemesis = getComponent(nextState, entityId, ComponentType.Nemesis) as NemesisComponent | undefined;
      if (nemesis) {
        const slotKey = `${nemesis.hierarchyId}:${nemesis.rankId}`;
        const nextSlots = { ...nextState.nemesisSlots };
        if (nextSlots[slotKey]) {
          nextSlots[slotKey] = nextSlots[slotKey]!.filter((id) => id !== entityId);
        }
        nextState = {
          ...nextState,
          nemesisSlots: nextSlots,
          events: [
            ...nextState.events,
            {
              type: GameEventType.NemesisVacancy,
              hierarchyId: nemesis.hierarchyId,
              rankId: nemesis.rankId,
              vacatedByEntityId: entityId
            }
          ]
        };
      }

      // Grant XP to killer if applicable (using Cartridge CR-vs-ECL hook when implemented)
      if (resolvedKillerId !== undefined) {
        const xpToGrant =
          getActiveRuleset(nextState).resolveKillXpReward?.(nextState, resolvedKillerId, entityId) ??
          fighter?.xpGiven ??
          0;
        if (xpToGrant > 0) {
          nextState = grantXp(nextState, resolvedKillerId, xpToGrant);
        }

        // Notify quest system if player killed it
        if (resolvedKillerId === getPlayerEntityId(state)) {
          const templateComp = getComponent(nextState, entityId, ComponentType.Template) as
            TemplateComponent | undefined;
          if (templateComp) {
            nextState = processQuestEvent(nextState, 'kill', templateComp.templateId, 1);
          }
        }
      }

      const pos = getComponent(nextState, entityId, ComponentType.Position) as PositionComponent | undefined;
      const deadTemplateComp = getComponent(nextState, entityId, ComponentType.Template) as
        TemplateComponent | undefined;
      const deadTemplate = deadTemplateComp ? nextState.campaign.entities[deadTemplateComp.templateId] : undefined;
      let corpseEntityId: EntityId | undefined;

      if (pos) {
        const isShopkeeper = getComponent(nextState, entityId, ComponentType.Shop) as ShopComponent | undefined;
        const deadInv = getComponent(nextState, entityId, ComponentType.Inventory) as InventoryComponent | undefined;
        const deadEquip = getComponent(nextState, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;

        // 1. Drop carried & equipped items (excluding ShopComponent.inventory and 'no_drop' natural armaments)
        const droppedEntityIds = new Set<EntityId>();
        const candidateIds: EntityId[] = [...(deadInv?.items ?? [])];
        if (deadEquip) {
          for (const slot of deadEquip.slots) {
            if (slot.equippedItem !== null && !candidateIds.includes(slot.equippedItem)) {
              candidateIds.push(slot.equippedItem);
            }
          }
        }

        const remainingInvIds: EntityId[] = [];
        for (const itemEntityId of candidateIds) {
          const itemTags = getComponent(nextState, itemEntityId, ComponentType.Tags) as TagsComponent | undefined;
          if (itemTags?.tags.includes('no_drop')) {
            remainingInvIds.push(itemEntityId);
            continue;
          }
          const itemComp = getComponent(nextState, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
          const itemDef = itemComp ? nextState.campaign.items[itemComp.itemId] : undefined;
          if (!itemComp || !itemDef) continue;

          nextState = addComponent(nextState, itemEntityId, { type: ComponentType.Position, x: pos.x, y: pos.y });
          droppedEntityIds.add(itemEntityId);
          nextState = addMessage(nextState, `${name} drops ${itemDef.name}.`, MessageLogCategory.CombatDeath);
        }

        if (deadInv && droppedEntityIds.size > 0) {
          nextState = addComponent(nextState, entityId, {
            ...deadInv,
            items: remainingInvIds
          });
        }

        // 2. Roll template-declared lootDrops (or fall back to global campaign lootTable)
        if (deadTemplate?.lootDrops && deadTemplate.lootDrops.length > 0) {
          for (const drop of deadTemplate.lootDrops) {
            if (!nextState.campaign.items[drop.itemId]) continue;
            if (rng.getUniform() > drop.chance) continue;
            const count =
              drop.maxCount <= drop.minCount ? drop.minCount : rng.getUniformInt(drop.minCount, drop.maxCount);
            const dropDef = nextState.campaign.items[drop.itemId]!;
            for (let i = 0; i < count; i++) {
              [nextState] = spawnItem(nextState, drop.itemId, pos.x, pos.y);
            }
            const qtyLabel = count > 1 ? `${count}x ` : '';
            nextState = addMessage(
              nextState,
              `${name} drops ${qtyLabel}${dropDef.name}.`,
              MessageLogCategory.CombatDeath
            );
          }
        } else {
          const lootTable = nextState.campaign.rules.spawning.lootTable;
          const lootDropChance = nextState.campaign.rules.spawning.lootDropChance;
          if (Object.keys(lootTable).length > 0 && rng.getUniform() < lootDropChance) {
            const itemId = rng.getWeightedValue(lootTable as Record<string, number>);
            if (itemId && nextState.campaign.items[itemId]) {
              const itemDef = nextState.campaign.items[itemId]!;
              [nextState] = spawnItem(nextState, itemId, pos.x, pos.y);
              nextState = addMessage(nextState, `${name} drops ${itemDef.name}.`, MessageLogCategory.CombatDeath);
            }
          }
        }

        // 3. Roll template currencyDrop or drop carried non-shop wallet balance
        const currencyCfg = resolveCurrencyConfig(nextState);
        const dropCurrencyBucket = (denominationId: string, amount: number, allowSubdivide = true): void => {
          if (amount <= 0) return;
          const matchingCoinDef = resolveCurrencyItemDefinition(nextState, denominationId);
          if (!matchingCoinDef) return;
          const denomUnitAmount = Math.max(1, matchingCoinDef.currencyGrant?.amount ?? 1);
          if (allowSubdivide && amount < denomUnitAmount) {
            const denomBaseUnit = toBaseUnits(1, denominationId, currencyCfg);
            const smallerDenoms = currencyCfg.denominations.filter((d) => d.baseMultiplier < denomBaseUnit);
            if (smallerDenoms.length > 0) {
              const baseValue = toBaseUnits(amount, denominationId, currencyCfg);
              const subBuckets = decomposeToCoins(baseValue, { ...currencyCfg, denominations: smallerDenoms });
              for (const sub of subBuckets) {
                if (sub.amount > 0) {
                  dropCurrencyBucket(sub.id, sub.amount, false);
                }
              }
            }
            return;
          }
          const charges = Math.max(1, Math.floor(amount / denomUnitAmount));
          const [afterSpawn, coinEntityId] = spawnItem(nextState, matchingCoinDef.id, pos.x, pos.y);
          nextState = afterSpawn;
          const coinComp = getComponent(nextState, coinEntityId, ComponentType.Item) as ItemComponent | undefined;
          if (coinComp) {
            nextState = addComponent(nextState, coinEntityId, { ...coinComp, charges });
          }
          const droppedBaseUnits = toBaseUnits(charges * denomUnitAmount, denominationId, currencyCfg);
          nextState = addMessage(
            nextState,
            `${name} drops ${formatCurrency(droppedBaseUnits, currencyCfg)}.`,
            MessageLogCategory.CombatDeath
          );
        };

        if (deadTemplate?.currencyDrop && rng.getUniform() <= deadTemplate.currencyDrop.chance) {
          const { denominationId, minAmount, maxAmount } = deadTemplate.currencyDrop;
          const rolled = maxAmount <= minAmount ? minAmount : rng.getUniformInt(minAmount, maxAmount);
          dropCurrencyBucket(denominationId, rolled);
        }

        if (!isShopkeeper) {
          const carriedBalance = getEntityCurrencyBalance(nextState, entityId);
          if (carriedBalance > 0) {
            const buckets = decomposeToCoins(carriedBalance, currencyCfg);
            let droppedAny = false;
            for (const bucket of buckets) {
              if (bucket.amount > 0) {
                dropCurrencyBucket(bucket.id, bucket.amount);
                droppedAny = true;
              }
            }
            if (!droppedAny) {
              nextState = addMessage(
                nextState,
                `${name} carried ${formatCurrency(carriedBalance, currencyCfg)}.`,
                MessageLogCategory.CombatDeath
              );
            }
          }
        }

        // 4. Invoke ruleset death hook (e.g. spawning arcane caster's wizards_spellbook) and physical corpse drop
        const activeRuleset = getActiveRuleset(nextState);
        if (activeRuleset.onEntityDied) {
          nextState = activeRuleset.onEntityDied(nextState, entityId, pos.x, pos.y, deathComp.killerId);
        }
        const willArchive = shouldArchiveDeceasedActor(nextState, entityId, deathDisposition);
        if (deathDisposition.spawnsCorpse) {
          const corpseResult = spawnCorpseForSlainEntity(nextState, entityId, pos.x, pos.y, {
            isArchivedNotable: willArchive
          });
          nextState = corpseResult.state;
          corpseEntityId = corpseResult.corpseEntityId;
        }
      } else {
        // Defer archival check below using deathDisposition
      }

      // Immediately expire/start-linger any continuous or lingering aura statuses anchored on the slain entity
      nextState = syncActorAuraAnchoredStatuses(nextState, entityId);

      // Emit SchemeNodeDisrupted if the dead entity was a minion
      const agreement = getComponent(nextState, entityId, ComponentType.Agreement) as AgreementComponent | undefined;
      if (agreement) {
        const mastermindId = agreement.mastermindId;
        const mastermindScheme = getComponent(nextState, mastermindId, ComponentType.Scheme) as
          SchemeComponent | undefined;
        const recipeId = mastermindScheme ? mastermindScheme.recipeId : '';
        nextState = {
          ...nextState,
          events: [
            ...nextState.events,
            {
              type: GameEventType.SchemeNodeDisrupted,
              schemeId: recipeId,
              mastermindId,
              minionId: entityId
            } as GameEvent
          ]
        };
      }

      // Intercept mastermind death to transfer Scheme to a minion (leaderless state)
      const schemeComp = getComponent(nextState, entityId, ComponentType.Scheme) as SchemeComponent | undefined;
      if (schemeComp && schemeComp.activeMinions.length > 0) {
        const newLeaderId = schemeComp.activeMinions[0]!;
        const updatedScheme: SchemeComponent = {
          ...schemeComp,
          isLeaderless: true,
          activeMinions: schemeComp.activeMinions.filter((id) => id !== newLeaderId)
        };
        nextState = addComponent(nextState, newLeaderId, updatedScheme);
        nextState = addComponent(nextState, newLeaderId, { type: ComponentType.Actor, speed: 100 });
        addActor(newLeaderId);

        const mastermindName = resolveEntityDisplayName(nextState, entityId, `Mastermind #${entityId}`);
        const newLeaderName = resolveEntityDisplayName(nextState, newLeaderId, `Minion #${newLeaderId}`);
        nextState = addMessage(
          nextState,
          `[DEBUG] Mastermind ${mastermindName} died! Transferring scheme ${schemeComp.recipeId} to minion ${newLeaderName} (leaderless state).`,
          MessageLogCategory.System
        );
      }

      // Record lightweight death memorial on surviving relatives/contacts and archive reconstructable soul snapshot
      nextState = recordSocialTargetDeath(nextState, entityId, {
        ...(resolvedKillerId !== undefined ? { killerId: resolvedKillerId } : {}),
        ...(deathComp.causeOfDeath !== undefined ? { causeOfDeath: deathComp.causeOfDeath } : {}),
        disposition: deathDisposition.disposition,
        ...(deathDisposition.afterlifeDestinationId !== undefined
          ? { afterlifeDestinationId: deathDisposition.afterlifeDestinationId }
          : {})
      });
      if (shouldArchiveDeceasedActor(nextState, entityId, deathDisposition)) {
        nextState = archiveDeceasedActor(nextState, entityId, deathDisposition, {
          deathAreaId: nextState.currentAreaId,
          ...(pos ? { deathPos: { x: pos.x, y: pos.y, ...(pos.z !== undefined ? { z: pos.z } : {}) } } : {}),
          ...(resolvedKillerId !== undefined ? { killerEntityId: resolvedKillerId } : {}),
          ...(deathComp.causeOfDeath !== undefined ? { causeOfDeath: deathComp.causeOfDeath } : {}),
          ...(corpseEntityId !== undefined ? { corpseEntityId } : {})
        });
      }

      // Clean up orphaned non-dropped items, worker reservations, and settlement/pasture/household roles before stripping entity
      nextState = releaseAllWorkerReservations(nextState, entityId);
      nextState = pruneDeadActorFromColonyRoles(nextState, entityId);
      nextState = pruneDeadActorFromHouseholds(nextState, entityId);
      nextState = recordCohortMemberDeath(nextState, entityId);
      nextState = cleanupDeadEntityOrphans(nextState, entityId);

      // Strip the dead entity from the world
      nextState = removeEntity(nextState, entityId);
      removeActor(entityId);
    }
  }

  return nextState;
}

/** Default negative HP threshold when dying state is enabled without an explicit campaign override (`-10`). */
const DEFAULT_DYING_DEATH_THRESHOLD_HP = -10;

/** Default per-round stabilization probability (`0.1`) when `campaign.rules.vitality` does not override. */
const DEFAULT_STABILIZATION_CHANCE = 0.1;

/** Default HP bleed lost per round while `vitalityState === 'dying'` (`1`). */
const DEFAULT_DYING_BLEED_PER_TURN = 1;

/** Outcome returned by `resolveActorDownedState`. */
export interface ActorDownedEvaluation {
  readonly dyingEnabled: boolean;
  readonly vitalityState: ActorVitalityState;
  readonly isDead: boolean;
  readonly deathThresholdHp: number;
}

/**
 * Evaluates whether `victimId` transitions to `'dying'` or `'dead'` when reaching `newHp <= 0`,
 * checking `RulesetContract.evaluateActorDownedState?` first and falling back to declarative
 * `campaign.rules.vitality` policies (`dyingEnabledForActors`, `defaultDeathThresholdHp`).
 *
 * @param state Readonly GameState.
 * @param victimId Damaged actor EntityId.
 * @param newHp Unclamped post-damage HP (`fighter.hp - damage`).
 * @param killerId Optional attacker EntityId.
 * @param causeOfDeath Optional cause-of-death label.
 * @returns Evaluated vitality state, death flag, and death threshold HP.
 */
export function resolveActorDownedState(
  state: Readonly<GameState>,
  victimId: EntityId,
  newHp: number,
  killerId?: EntityId,
  causeOfDeath?: string
): ActorDownedEvaluation {
  const ruleset = getActiveRuleset(state as GameState);
  if (ruleset.evaluateActorDownedState) {
    const res = ruleset.evaluateActorDownedState(state, victimId, newHp, killerId, causeOfDeath);
    return {
      dyingEnabled: res.deathThresholdHp < 0 || res.vitalityState === 'dying' || res.vitalityState === 'stable',
      vitalityState: res.vitalityState,
      isDead: res.isDead,
      deathThresholdHp: res.deathThresholdHp
    };
  }

  const vitalityRules = state.campaign?.rules?.vitality;
  const dyingMode = vitalityRules?.dyingEnabledForActors ?? false;
  const isPlayer = isPlayerEntity(state, victimId);
  const dyingEnabled = dyingMode === true || dyingMode === 'all' || (dyingMode === 'player_only' && isPlayer);

  if (!dyingEnabled) {
    return {
      dyingEnabled: false,
      vitalityState: newHp <= 0 ? 'dead' : 'alive',
      isDead: newHp <= 0,
      deathThresholdHp: 0
    };
  }

  const fighter = getComponent(state, victimId, ComponentType.Fighter) as FighterComponent | undefined;
  const deathThresholdHp =
    fighter?.deathThresholdHp ?? vitalityRules?.defaultDeathThresholdHp ?? DEFAULT_DYING_DEATH_THRESHOLD_HP;

  if (newHp > 0) {
    return {
      dyingEnabled: true,
      vitalityState: 'alive',
      isDead: false,
      deathThresholdHp
    };
  }

  if (newHp > deathThresholdHp) {
    return {
      dyingEnabled: true,
      vitalityState: 'dying',
      isDead: false,
      deathThresholdHp
    };
  }

  return {
    dyingEnabled: true,
    vitalityState: 'dead',
    isDead: true,
    deathThresholdHp
  };
}

/**
 * Advances one turn of the dying/stabilization lifecycle on `entityId` (`M219`).
 * Actors with `FighterComponent.vitalityState === 'dying'` either stabilize into `'stable'`
 * (stopping further bleed) or lose `defaultDyingBleedPerTurn` HP until reaching
 * `deathThresholdHp`, at which point a single `DeathComponent` / `processDeathSystem` pass executes.
 *
 * @param state Current immutable GameState.
 * @param entityId Actor EntityId starting its turn.
 * @returns Updated GameState.
 */
export function processDyingAndStabilizationTick(state: GameState, entityId: EntityId): GameState {
  if (getComponent(state, entityId, ComponentType.Death) !== undefined) {
    return state;
  }

  const fighter = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!fighter || (fighter.vitalityState !== 'dying' && fighter.vitalityState !== 'stable')) {
    return state;
  }

  const ruleset = getActiveRuleset(state);
  if (ruleset.evaluateActorStabilizationTick) {
    const res = ruleset.evaluateActorStabilizationTick(state, entityId);
    return res.state;
  }

  if (fighter.vitalityState !== 'dying') {
    return state;
  }

  const vitalityRules = state.campaign?.rules?.vitality;
  const deathThresholdHp =
    fighter.deathThresholdHp ?? vitalityRules?.defaultDeathThresholdHp ?? DEFAULT_DYING_DEATH_THRESHOLD_HP;
  const stabChance = Math.max(
    0,
    Math.min(1, vitalityRules?.defaultStabilizationChance ?? DEFAULT_STABILIZATION_CHANCE)
  );
  const bleedPerTurn = Math.max(0, vitalityRules?.defaultDyingBleedPerTurn ?? DEFAULT_DYING_BLEED_PER_TURN);
  const name = resolveEntityDisplayName(state, entityId, 'Someone');

  const stabilized = stabChance >= 1 || (stabChance > 0 && rng.getUniform() < stabChance);
  if (stabilized) {
    const nextState = addComponent(state, entityId, {
      ...fighter,
      vitalityState: 'stable',
      deathThresholdHp
    });
    return addMessage(nextState, `${name} stabilizes and stops bleeding.`, MessageLogCategory.System);
  }

  const nextHp = fighter.hp - bleedPerTurn;
  if (nextHp <= deathThresholdHp) {
    const causeOfDeath = fighter.downedCauseOfDeath ?? 'bleeding';
    let nextState = addComponent(state, entityId, {
      ...fighter,
      hp: nextHp,
      vitalityState: 'dead',
      deathThresholdHp
    });
    nextState = addComponent(nextState, entityId, {
      type: ComponentType.Death,
      ...(fighter.downedKillerId !== undefined ? { killerId: fighter.downedKillerId } : {}),
      causeOfDeath
    });
    return processDeathSystem(nextState);
  }

  const nextState = addComponent(state, entityId, {
    ...fighter,
    hp: nextHp,
    vitalityState: 'dying',
    deathThresholdHp
  });
  return addMessage(nextState, `${name} bleeds (${nextHp} HP).`, MessageLogCategory.CombatHit);
}
