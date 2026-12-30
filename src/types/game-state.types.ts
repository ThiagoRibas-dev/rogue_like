import type {
  ActorDeathDisposition,
  Component,
  ImmediateReactionTrigger,
  InteractionChain
} from './components.types.ts';
import type { CampaignData } from './campaign.types.ts';
import type { Quest } from './quests.types.ts';
import type { Intent } from './intents/intent.union.ts';
import type { GameEvent } from './events.types.ts';
import type { ApplyIntentTarget, VerbOption } from './intents/interaction.intents.ts';
import type { Verb } from '../constants/verbs.constants.ts';
import type { PendingKnowledgePropagation, PendingRumorPropagation } from './knowledge.types.ts';
import type { RoomBounds } from './encounter.types.ts';
import type { ColonySimulationState } from './colony.types.ts';
import type { MacroWorldState } from './macro_world.types.ts';
import type { ChunkedWorldGrid, SerializedStreamingWorldState } from './world-chunk.types.ts';
import type { AutomapNote } from './automap3d.types.ts';
import type { GenealogyRecord, HouseholdRecord, RuntimeSpeciesCompatibilityRuleEntry } from './lifecycle.types.ts';
import type { ActiveCampaignEndingState, LegacyLineageEntry } from './ending.types.ts';

/**
 * Enum defining the engine mode.
 */
export enum EngineMode {
  TurnBased = 'turn-based',
  RTwP = 'rtwp'
}

/**
 * Enum defining the current UI interaction mode.
 * Controls how keyboard input is interpreted (game actions vs. menu selections).
 * Serializable for M7 save/load.
 */
export const enum UIMode {
  MainMenu = 'main_menu',
  RulesetSelect = 'ruleset_select',
  CampaignSelect = 'campaign_select',
  Game = 'game',
  Inventory = 'inventory',
  GameOver = 'game_over',
  Settings = 'settings',
  Factions = 'factions',
  Dialogue = 'dialogue',
  Quests = 'quests',
  Investigation = 'investigation',
  Editor = 'editor',
  Debug = 'debug',
  VerbMenu = 'verb_menu',
  Dossier = 'dossier',
  Trade = 'trade',
  Services = 'services',
  Ledger = 'ledger',
  Legends = 'legends',
  Automap = 'automap',
  Homestead = 'homestead',
  CartridgeModal = 'cartridge_modal',
  CampaignEnding = 'campaign_ending'
}

/**
 * Branded type for Entity ID to prevent mixing it up with other numeric types.
 */
export type EntityId = number & { readonly __brand: unique symbol };

/**
 * Helper to cast a number to EntityId.
 * @param id The numeric ID to cast.
 * @returns The branded EntityId.
 */
export function toEntityId(id: number): EntityId {
  return id as EntityId;
}

/**
 * Structure representing a map tile, pointing to a definition in the registry.
 */
export interface Tile {
  readonly tileId: string;
  readonly x: number;
  readonly y: number;
  readonly z?: number | undefined;
  readonly explored: boolean;
}

/**
 * Lazy, JSON-serializable sparse cellular physics plane for a single Z-level of a finite map.
 */
export interface FinitePhysicsSlice {
  readonly fluid: ReadonlyArray<number>;
  readonly temperature: ReadonlyArray<number>;
  readonly materialId: ReadonlyArray<number>;
  readonly dirtyFlags: number;
  readonly lastSimulatedTurn: number;
}

/**
 * Sparse per-Z physics overlay storing fluids, temperature, and materials on finite maps.
 */
export interface FinitePhysicsOverlay {
  readonly slices: Readonly<Record<number, FinitePhysicsSlice>>;
}

/**
 * Interface representing the game map with a flat tiles grid and optional multi-Z slices / chunk grid.
 */
export interface GameMap {
  readonly width: number;
  readonly height: number;
  readonly tiles: ReadonlyArray<Tile>;
  readonly zSlices?: Readonly<Record<number, ReadonlyArray<Tile>>> | undefined;
  readonly zBounds?: { readonly minZ: number; readonly maxZ: number } | undefined;
  readonly minZ?: number | undefined;
  readonly maxZ?: number | undefined;
  readonly isFullyExplored?: boolean;
  readonly chunkGrid?: ChunkedWorldGrid | undefined;
  readonly physicsOverlay?: FinitePhysicsOverlay | undefined;
  /** Monotonically incremented whenever tile layout edits occur (`mutateMapTile` / `setTileIdAt`). */
  readonly mapMutationEpoch?: number | undefined;
}

/**
 * A message to be displayed in the Message Log UI.
 */
export interface LogMessage {
  readonly text: string;
  readonly cssClass?: string;
  readonly count?: number;
}

/**
 * A transient visual effect to be rendered on the map.
 */
export interface VisualEffect {
  readonly id: string;
  readonly type: 'floating_text';
  readonly x: number;
  readonly y: number;
  readonly content: string;
  readonly color: string;
  readonly expiresAt: number; // performance.now() + duration
  /** Optional vertical anchor mode (`'center'` default, `'above_actor'` for top-edge head feedback). */
  readonly anchor?: 'center' | 'above_actor' | undefined;
  /** Optional deduplication key; replaces any existing active VisualEffect sharing the same key. */
  readonly dedupeKey?: string | undefined;
}

/**
 * Data associated with an inactive/saved area.
 */
export interface AreaData {
  readonly map: GameMap;
  readonly entities: ReadonlyArray<EntityId>;
  readonly components: ReadonlyMap<EntityId, Readonly<Record<string, Component>>>;
  readonly spatialIndex: ReadonlyMap<string, ReadonlyArray<EntityId>>;
  readonly rooms: ReadonlyArray<RoomBounds>;
  readonly lastSpawnTurn: number;
  readonly lastVisitedTurn?: number | undefined;
}

/**
 * Data associated with an entity stored in global persistence, disconnected from the active Area.
 */
export interface PersistentEntityRecord {
  readonly areaId: string;
  readonly components: Readonly<Record<string, Component>>;
}

/**
 * Normalized stripped ECS archive for a deceased or afterlife-bound actor enabling exact-EntityId resurrection
 * (*Raise Dead*, *Resurrection*, *True Resurrection*, *Wish*) and afterlife tracking without duplicating snapshots
 * across every survivor's `SocialGraphComponent` edge.
 */
export interface DeceasedActorArchiveRecord {
  readonly archiveSchemaVersion?: number | undefined;
  readonly entityId: EntityId;
  readonly displayName: string;
  readonly templateId?: string | undefined;
  readonly factionId?: string | undefined;
  readonly diedAtTurn: number;
  readonly deathAreaId: string;
  readonly deathPos?: { readonly x: number; readonly y: number; readonly z?: number | undefined } | undefined;
  readonly killerEntityId?: EntityId | undefined;
  readonly causeOfDeath?: string | undefined;
  readonly disposition: ActorDeathDisposition;
  readonly afterlifeDestinationId?: string | undefined;
  readonly resurrectable: boolean;
  readonly corpseEntityId?: EntityId | undefined;
  readonly archivedComponents: Readonly<Record<string, Component>>;
}

/** Category classifying a hidden or exposed `SecretRecord` (`§Q #4`). */
export type SecretCategory = 'crime' | 'taboo' | 'exclusivity_breach' | 'scheme' | 'oath_breach' | 'custom';

/** Strength tier for an interpersonal leverage `HookRecord` (CK3 weak single-use vs. strong reusable cooldown). */
export type HookStrength = 'weak' | 'strong';

/** Provenance channel describing how a `HookRecord` was acquired. */
export type HookOrigin = 'blackmail' | 'favor' | 'oath' | 'debt' | 'scheme_leverage';

/**
 * Normalized secret record stored in `GameState.socialSecrets` (`§O.3`, `§O.7`, `§Q #4`).
 * Tracks who committed the act, who knows about it, and whether it has been publicly exposed.
 */
export interface SecretRecord {
  readonly secretId: string;
  readonly subjectEntityId: EntityId;
  readonly accompliceEntityId?: EntityId | undefined;
  readonly category: SecretCategory;
  readonly deedTags: ReadonlyArray<string>;
  readonly severity: number;
  readonly summary: string;
  readonly createdTurn: number;
  readonly areaId: string;
  readonly knowerEntityIds: ReadonlyArray<EntityId>;
  readonly exposed: boolean;
  readonly exposedAtTurn?: number | undefined;
  readonly rumorId?: string | undefined;
  /** Mask alias under which this secret crime was committed, enabling `expose_secret` bounty linking (`M208`). */
  readonly linkedAliasId?: string | undefined;
}

/** Recorded criminal offense entry bundled inside a jurisdictional `BountyRecord` (`M208`). */
export interface BountyOffenseEntry {
  readonly offenseId: string;
  readonly label: string;
  readonly deedTags: ReadonlyArray<string>;
  readonly fineUnits: number;
  readonly recordedTurn: number;
  readonly areaId?: string | undefined;
}

/** Qualitative wanted severity tier derived from total active fine units in a jurisdiction. */
export type WantedTier = 'none' | 'petty' | 'wanted' | 'notorious' | 'marked_for_capture';

/** Persistent jurisdictional bounty warrant keyed by `${jurisdictionId}::${aliasId ?? offenderEntityId}` (`M208`). */
export interface BountyRecord {
  readonly bountyId: string;
  readonly jurisdictionId: string;
  readonly factionId: string;
  /** True `EntityId` when unmasked or exposed; omitted while isolated to an unblown `IdentityMaskComponent` alias. */
  readonly offenderEntityId?: EntityId | undefined;
  /** Persistent mask alias ID when committed disguised (`IdentityMaskComponent.aliasId`). */
  readonly aliasId?: string | undefined;
  readonly aliasDisplayName?: string | undefined;
  readonly totalFineUnits: number;
  readonly arrestable: boolean;
  readonly confiscateStolen: boolean;
  readonly allowFineSettlement: boolean;
  readonly allowBribe: boolean;
  readonly offenses: ReadonlyArray<BountyOffenseEntry>;
  readonly lastUpdatedTurn: number;
  readonly status: 'active' | 'cleared_fine' | 'cleared_bribe' | 'cleared_jail';
}

/**
 * Normalized interpersonal leverage hook stored in `GameState.socialHooks` (`§O.7`, `§Q #4`).
 * Weak hooks are single-use and expire; strong hooks enter cooldown on use and break only if their underlying secret is exposed.
 */
export interface HookRecord {
  readonly hookId: string;
  readonly holderEntityId: EntityId;
  readonly targetEntityId: EntityId;
  readonly strength: HookStrength;
  readonly origin: HookOrigin;
  readonly sourceSecretId?: string | undefined;
  readonly label: string;
  readonly acquiredTurn: number;
  readonly expiresAtTurn?: number | undefined;
  readonly cooldownUntilTurn?: number | undefined;
  readonly consumed: boolean;
}

/** Represents adjustments to an area's budget and tags applied by schemes or mastermind actions. */
export interface AreaMutation {
  readonly addedTags: ReadonlyArray<string>;
  readonly budgetModifier: number;
}

/** Holds the collection of suspects, discovered clues, and exposed mastermind agreements in active campaigns. */
export interface InvestigationKnowledge {
  readonly knownActors: ReadonlyArray<EntityId>;
  readonly exposedAgreements: ReadonlyArray<{ readonly minionId: EntityId; readonly mastermindId: EntityId }>;
  readonly lastClueTurn: number;
  readonly lastStallTriggerTurn?: number | undefined;
}

/** Tracks a scheduled background conflict/rivalry between persistent NPCs awaiting resolution. */
export interface PendingRivalry {
  readonly id: string;
  readonly type: 'duel' | 'betrayal' | 'recruitment' | 'training' | 'territory_shift';
  readonly sourceEntityId: EntityId;
  readonly targetEntityId?: EntityId;
  readonly targetAreaId?: string;
  readonly turnCreated: number;
  readonly resolutionTurn: number;
}

/**
 * Tracks the state of the drama pacing engine including budget, cooldowns, and domains.
 */
export interface DramaTracker {
  readonly globalBudget: number;
  readonly domainBudgets: Readonly<Record<string, number>>;
  readonly activeCooldowns: Readonly<Record<string, number>>;
  readonly lastMajorEventTurn: number;
}

/**
 * Metrics tracked for balance tuning and analytics.
 */
export interface TelemetryMetrics {
  readonly playerDeaths: number;
  readonly damageTaken: number;
  readonly resourcesConsumed: number;
  readonly questsCompleted: number;
}

/** Discriminated reference to a sub-target owned by a targeted actor (item, natural limb, class bulk, or batch). */
export type SubTargetRef =
  | { readonly kind: 'entity'; readonly entityId: EntityId }
  | { readonly kind: 'item'; readonly itemEntityId: EntityId }
  | { readonly kind: 'natural_limb'; readonly limbId: string; readonly limbIndex?: number | undefined }
  | { readonly kind: 'all_matching'; readonly filterKey: string }
  | { readonly kind: 'batch'; readonly refs: ReadonlyArray<SubTargetRef> }
  | {
      readonly kind: 'spell_choice';
      readonly classId: string;
      readonly spellId: string;
      readonly slotId?: string | undefined;
      readonly spellLevel?: number | undefined;
    }
  | { readonly kind: 'energy_type'; readonly energyType: string }
  | { readonly kind: 'breath_mode'; readonly modeId: string };

/** UI-ready candidate entry shown in the Tier 1 Console Sub-Target Picker modal. */
export interface SubTargetCandidateDTO {
  readonly ref: SubTargetRef;
  readonly label: string;
  readonly categoryLabel: string;
  readonly detail?: string | undefined;
  readonly isEquippedOrNatural: boolean;
}

/** Transient UI state on GameState when the player must choose a sub-target on a selected entity. */
export interface PendingSubTargetSelection {
  readonly actorId: EntityId;
  readonly targetEntityId: EntityId;
  readonly targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined };
  readonly promptTitle: string;
  readonly context: TargetingContext;
  readonly candidates: ReadonlyArray<SubTargetCandidateDTO>;
}

/** Single actionable option presented in an off-turn immediate reaction prompt modal. */
export interface PendingReactionOption {
  readonly optionId: string;
  readonly reactionKey: string;
  readonly label: string;
  readonly detail: string;
  readonly actionCost: 'immediate' | 'free';
  readonly kind: 'spell' | 'discharge_status' | 'pool_ability' | 'psionic' | 'counterspell' | 'maneuver_counter';
  /** Specific acting entity for this option when multiple party reactors offer reactions in one prompt. */
  readonly reactorId?: EntityId | undefined;
  readonly spellId?: string | undefined;
  readonly classId?: string | undefined;
  readonly statusEffectId?: string | undefined;
  readonly poolId?: string | undefined;
  readonly maneuverId?: string | undefined;
  readonly switchToStanceId?: string | undefined;
}

/** Discriminated continuation context stored while awaiting player confirmation on a paused reaction opportunity. */
export type PendingReactionDeferredContext =
  | {
      readonly kind: 'lethal_damage';
      readonly victimId: EntityId;
      readonly newHp: number;
      readonly killerId?: EntityId | undefined;
      readonly interaction?: InteractionChain | undefined;
    }
  | {
      readonly kind: 'incoming_attack';
      readonly attackerId: EntityId;
      readonly defenderId: EntityId;
      readonly isChargeAttack?: boolean | undefined;
      readonly skipActionBudgetCheck?: boolean | undefined;
      readonly flatAttackBonus?: number | undefined;
      readonly damageBonus?: number | undefined;
      readonly incomingDamageMultiplier?: number | undefined;
      readonly defenseAcFloor?: number | undefined;
      readonly attackNegated?: boolean | undefined;
      readonly isRangedAttack?: boolean | undefined;
      readonly interaction?: InteractionChain | undefined;
      readonly deferredStrikeManeuver?:
        | {
            readonly deckId: string;
            readonly maneuverId: string;
            readonly actionCost: 'standard' | 'move' | 'full_round' | 'swift' | 'immediate';
            readonly consumedDualBoostLatch?: boolean | undefined;
            readonly skipActionBudgetCheck?: boolean | undefined;
            readonly skipChargeMovementOnReplay?: boolean | undefined;
            readonly forcedAttackRoll?: number | undefined;
            readonly forcedPreAttackSkillRoll?: number | undefined;
            readonly preferredHealRecipientId?: EntityId | undefined;
          }
        | undefined;
      readonly deferredDeckRecovery?:
        | {
            readonly deckId: string;
            readonly skipActionBudgetCheck?: boolean | undefined;
            readonly forcedAttackRoll?: number | undefined;
          }
        | undefined;
    }
  | {
      readonly kind: 'incoming_save';
      readonly targetId: EntityId;
      readonly saveType: 'fort' | 'ref' | 'will';
      readonly saveModifier: number;
      readonly dc: number;
      readonly saveEffect?: 'negates' | 'half' | 'partial' | 'disbelief' | 'none' | undefined;
      readonly effectId?: string | undefined;
      readonly effectTags?: ReadonlyArray<string> | undefined;
      readonly sourceEntityId?: number | undefined;
      readonly forcedNaturalRoll?: number | undefined;
      readonly replacementSaveTotal?: number | undefined;
      readonly replacementSaveNaturalRoll?: number | undefined;
      readonly replacementAllowAutoFailOnOne?: boolean | undefined;
    }
  | {
      readonly kind: 'enemy_spell';
      readonly casterId: EntityId;
      readonly spellId: string;
      readonly targetX: number;
      readonly targetY: number;
      readonly targetZ: number;
      readonly effectiveCasterLevel: number;
      readonly govAbScore: number;
      readonly govAbMod: number;
      readonly concMod: number;
      readonly dcBonus: number;
      readonly spellPenetrationBonus: number;
      readonly totalBab: number;
      readonly castId: string;
    }
  | {
      readonly kind: 'skill_check';
      readonly actorId: EntityId;
      readonly skillId: string;
      readonly dc: number;
      readonly takeMode?: 'roll' | 'take10' | 'take20' | undefined;
      readonly effectTags?: ReadonlyArray<string> | undefined;
      readonly forcedD20?: number | undefined;
    };

/** Transient UI/simulation prompt paused on GameState awaiting an Accept or Decline decision for an immediate reaction. */
export interface PendingReactionPrompt {
  readonly promptId: string;
  readonly reactorId: EntityId;
  readonly trigger: ImmediateReactionTrigger;
  readonly title: string;
  readonly summary: string;
  readonly options: ReadonlyArray<PendingReactionOption>;
  readonly deferredContext: PendingReactionDeferredContext;
}

/** Metadata carried while spatial targeting mode is active. */
export interface TargetingContext {
  readonly verb: string;
  readonly toolEntityId?: EntityId | undefined;
  readonly companionEntityId?: EntityId | undefined;
  readonly spellId?: string | undefined;
  readonly classId?: string | undefined;
  readonly slotId?: string | undefined;
  readonly spellLevel?: number | undefined;
  readonly requestedAugmentPp?: number | undefined;
  readonly convertedSpellId?: string | undefined;
  readonly metamagicFeatIds?: ReadonlyArray<string> | undefined;
  readonly metapsionicFeatIds?: ReadonlyArray<string> | undefined;
  readonly aoeShape?: 'single' | 'burst' | 'emanation' | 'spread' | 'cone' | 'line' | 'cylinder' | 'wall' | undefined;
  readonly skipAllies?: boolean | undefined;
  readonly isOffensive?: boolean | undefined;
  readonly subTarget?: SubTargetRef | undefined;
  readonly targetItemEntityId?: EntityId | undefined;
  readonly autoSelectSubTarget?: boolean | undefined;
}

/** Transient context carried on `GameState.activeDialogue` when conversing with an archived soul or corpse imprint (`M221A`). */
export interface DeceasedSoulDialogueContext {
  readonly mode: 'corpse_commune' | 'resurrection_negotiation';
  readonly casterEntityId: EntityId;
  readonly spellId: string;
  readonly casterLevel: number;
  readonly targetPos?: { readonly x: number; readonly y: number; readonly z?: number | undefined } | undefined;
  readonly questionsRemaining?: number | undefined;
  readonly askedQuestionIds?: ReadonlyArray<string> | undefined;
  readonly negotiationAttempted?: boolean | undefined;
}

/**
 * Immutable shape of the global game state.
 */
export interface GameState {
  readonly campaignId: string;
  readonly campaign: CampaignData;
  readonly dynamicQuests: Readonly<Record<string, Quest>>;
  readonly entities: ReadonlyArray<EntityId>;
  readonly components: ReadonlyMap<EntityId, Readonly<Record<string, Component>>>;
  readonly map: GameMap;
  readonly fovNeedsUpdate: boolean;
  readonly cachedFov: ReadonlySet<number>;
  readonly nextEntityId: number;
  /** Counter used to generate unique ItemInstanceIds for new item entities. */
  readonly nextItemInstanceId: number;
  /** Counter used to generate unique dynamic quest IDs. */
  readonly nextQuestId: number;
  readonly messages: ReadonlyArray<LogMessage>;
  readonly events: ReadonlyArray<GameEvent>;
  readonly currentAreaId: string;
  readonly activeRooms: ReadonlyArray<RoomBounds>;
  readonly lastSpawnTurn: number;
  readonly areas: ReadonlyMap<string, AreaData>;
  readonly persistentEntities: ReadonlyMap<EntityId, PersistentEntityRecord>;
  readonly spatialIndex: ReadonlyMap<string, ReadonlyArray<EntityId>>;
  readonly isGameOver: boolean;
  /** Tracks faction hierarchy slot occupancy. Key = hierarchyId:rankId, Value = array of EntityIds filling those slots. */
  readonly nemesisSlots: Readonly<Record<string, ReadonlyArray<EntityId>>>;
  /** Tracks turn at which each hierarchy slot vacancy was created. */
  readonly vacancyTurns?: Readonly<Record<string, number>> | undefined;
  /** Global turn counter for cooldown tracking. */
  readonly globalTurn: number;
  /** EntityId of the actor currently taking its active turn (for on-turn vs off-turn immediate action rules). */
  readonly activeTurnEntityId?: EntityId | undefined;
  /** Cooldown tracker: turn number of the last cheat-death event globally. */
  readonly lastCheatDeathTurn: number;
  /**
   * Current UI mode. Controls how keyboard input is interpreted.
   * 'game' = normal play; 'inventory' = inventory panel open.
   */
  readonly uiMode: UIMode;
  /** Active cartridge-contributed modal ID (e.g. 'char_creation', 'level_up', 'character_sheet', 'spellbook') when uiMode === UIMode.CartridgeModal. */
  readonly activeCartridgeModalId?: string | undefined;
  readonly targetingMode?:
    | {
        readonly active: boolean;
        readonly x: number;
        readonly y: number;
        readonly z?: number | undefined;
        readonly radius?: number | undefined;
        readonly maxRangeTiles?: number | undefined;
        readonly context?: TargetingContext | undefined;
      }
    | undefined;
  readonly pendingSubTargetSelection?: PendingSubTargetSelection | undefined;
  readonly pendingReactionPrompt?: PendingReactionPrompt | undefined;
  readonly inspectMode?:
    | {
        readonly active: boolean;
        readonly x: number;
        readonly y: number;
        readonly z?: number | undefined;
      }
    | undefined;
  readonly activeDialogue?:
    | {
        readonly treeId: string;
        readonly currentNodeId: string;
        readonly npcEntityId: EntityId;
        readonly textOverride?: string;
        readonly deceasedSoulContext?: DeceasedSoulDialogueContext | undefined;
      }
    | undefined;
  readonly activeTrade?:
    | {
        readonly npcEntityId: EntityId;
      }
    | undefined;
  readonly activeService?:
    | {
        readonly npcEntityId: EntityId;
      }
    | undefined;
  readonly identifiedItems: ReadonlySet<string>;
  readonly itemUnidentifiedNames: ReadonlyMap<string, string>;
  readonly engineMode: EngineMode;
  readonly visualEffects: ReadonlyArray<VisualEffect>;
  readonly rtwpState: {
    readonly paused: boolean;
    readonly speedMultiplier: number;
  };
  readonly isRotated: boolean;
  readonly is3D: boolean;
  readonly zoomLevel: number;
  /** Ephemeral Z-slice camera peek offset relative to the player's current Z-level. */
  readonly cameraZOffset?: number | undefined;
  /** Indicates if this is a temporary sandbox run, which should skip saving. */
  readonly isSandbox?: boolean;
  readonly playerCommandQueue: ReadonlyArray<Intent>;
  readonly investigation: InvestigationKnowledge;
  readonly historicalLedger: ReadonlyArray<GameEvent>;
  readonly factionEntityIds: Readonly<Record<string, EntityId>>;
  readonly areaEntityIds: Readonly<Record<string, EntityId>>;
  readonly pendingKnowledge: ReadonlyArray<PendingKnowledgePropagation>;
  readonly pendingRumors: ReadonlyArray<PendingRumorPropagation>;
  readonly pendingRivalries: ReadonlyArray<PendingRivalry>;
  readonly dramaTracker: DramaTracker;
  readonly verbMenu?:
    | {
        readonly target: ApplyIntentTarget;
        readonly toolEntityId?: EntityId;
        readonly availableVerbs: ReadonlyArray<Verb>;
        /** Every engine verb flagged valid/invalid, used to illuminate the menu. */
        readonly verbOptions: ReadonlyArray<VerbOption>;
      }
    | undefined;
  readonly telemetry: TelemetryMetrics;
  readonly colonyState?: ColonySimulationState | undefined;
  readonly macroWorld?: MacroWorldState | undefined;
  /** Player-pinned 3D automap notes stored across areas and Z-levels. */
  readonly automapNotes?: ReadonlyArray<AutomapNote> | undefined;
  /** Normalized archive of notable/bonded/resurrectable deceased and afterlife-bound actors keyed by `String(entityId)`. */
  readonly deceasedActors?: Readonly<Record<string, DeceasedActorArchiveRecord>> | undefined;
  /** Normalized registry of hidden and exposed actor secrets keyed by `secretId` (`M206`). */
  readonly socialSecrets?: Readonly<Record<string, SecretRecord>> | undefined;
  /** Normalized registry of active, cooling-down, and consumed weak/strong social hooks keyed by `hookId` (`M206`). */
  readonly socialHooks?: Readonly<Record<string, HookRecord>> | undefined;
  /** Jurisdictional bounty warrants keyed by `bountyId` (`M208`). */
  readonly bounties?: Readonly<Record<string, BountyRecord>> | undefined;
  /** Top-level domestic/kinship household estate records keyed by `householdId` (`M212`). */
  readonly households?: Readonly<Record<string, HouseholdRecord>> | undefined;
  /** Active campaign ending modal trigger snapshot when `uiMode === UIMode.CampaignEnding` (`M213`). */
  readonly activeCampaignEnding?: ActiveCampaignEndingState | undefined;
  /** End condition IDs that have already triggered in this run (prevents re-triggering after `allowContinueAfter`) (`M213`). */
  readonly completedEndConditionIds?: ReadonlyArray<string> | undefined;
  /** Chronological snapshots of previous protagonist generations across heir successions (`M213`). */
  readonly lineageHistory?: ReadonlyArray<LegacyLineageEntry> | undefined;
  /** Scoped, `sourcePath`-revocable Layer-3 runtime species compatibility rules (`Task 222.6`). */
  readonly runtimeSpeciesCompatibilityRules?: ReadonlyArray<RuntimeSpeciesCompatibilityRuleEntry> | undefined;
  /** Immutable biological parentage DAG persisting across death, unloading, and severed social bonds (`Task 222.6`). */
  readonly genealogy?: Readonly<Record<string, GenealogyRecord>> | undefined;
}

/**
 * Shape of AreaData when serialized to JSON.
 */
export interface SerializedAreaData {
  readonly map: GameMap;
  readonly entities: ReadonlyArray<EntityId>;
  readonly components: ReadonlyArray<[EntityId, Readonly<Record<string, Component>>]>;
  readonly rooms?: ReadonlyArray<RoomBounds>;
  readonly lastSpawnTurn?: number;
  readonly lastVisitedTurn?: number | undefined;
  readonly streamingState?: SerializedStreamingWorldState | undefined;
}

/**
 * Shape of PersistentEntityRecord when serialized.
 */
export interface SerializedPersistentEntityRecord {
  readonly areaId: string;
  readonly components: Readonly<Record<string, Component>>;
}

/**
 * Shape of GameState when serialized to JSON.
 */
export interface SerializedGameState {
  readonly saveSchemaVersion?: number | undefined;
  readonly campaignId: string;
  readonly dynamicQuests: Readonly<Record<string, Quest>>;
  readonly entities: ReadonlyArray<EntityId>;
  readonly components: ReadonlyArray<[EntityId, Readonly<Record<string, Component>>]>;
  readonly map: GameMap;
  readonly nextEntityId: number;
  readonly nextItemInstanceId: number;
  readonly nextQuestId: number;
  readonly messages: ReadonlyArray<LogMessage>;
  readonly currentAreaId: string;
  readonly activeRooms?: ReadonlyArray<RoomBounds>;
  readonly lastSpawnTurn?: number;
  readonly areas: ReadonlyArray<[string, SerializedAreaData]>;
  readonly persistentEntities: ReadonlyArray<[EntityId, SerializedPersistentEntityRecord]>;
  readonly isGameOver: boolean;
  readonly nemesisSlots: Readonly<Record<string, ReadonlyArray<EntityId>>>;
  readonly vacancyTurns?: Readonly<Record<string, number>> | undefined;
  readonly globalTurn: number;
  readonly lastCheatDeathTurn: number;
  readonly uiMode: UIMode;
  readonly activeDialogue?:
    | {
        readonly treeId: string;
        readonly currentNodeId: string;
        readonly npcEntityId: number;
        readonly textOverride?: string;
        readonly deceasedSoulContext?: DeceasedSoulDialogueContext | undefined;
      }
    | undefined;
  readonly activeTrade?:
    | {
        readonly npcEntityId: number;
      }
    | undefined;
  readonly activeService?:
    | {
        readonly npcEntityId: number;
      }
    | undefined;
  readonly identifiedItems: ReadonlyArray<string>;
  readonly itemUnidentifiedNames: ReadonlyArray<[string, string]>;
  readonly engineMode: EngineMode;
  readonly visualEffects: ReadonlyArray<VisualEffect>;
  readonly rtwpState: {
    readonly paused: boolean;
    readonly speedMultiplier: number;
  };
  readonly isRotated: boolean;
  readonly is3D: boolean;
  readonly zoomLevel: number;
  /** Ephemeral Z-slice camera peek offset relative to the player's current Z-level. */
  readonly cameraZOffset?: number | undefined;
  readonly investigation: InvestigationKnowledge;
  readonly historicalLedger: ReadonlyArray<GameEvent>;
  readonly factionEntityIds: Readonly<Record<string, EntityId>>;
  readonly areaEntityIds: Readonly<Record<string, EntityId>>;
  readonly pendingKnowledge: ReadonlyArray<PendingKnowledgePropagation>;
  readonly pendingRumors: ReadonlyArray<PendingRumorPropagation>;
  readonly pendingRivalries: ReadonlyArray<PendingRivalry>;
  readonly dramaTracker: DramaTracker;
  readonly telemetry?: TelemetryMetrics;
  readonly streamingState?: SerializedStreamingWorldState | undefined;
  readonly colonyState?: ColonySimulationState | undefined;
  readonly macroWorld?: MacroWorldState | undefined;
  readonly automapNotes?: ReadonlyArray<AutomapNote> | undefined;
  readonly deceasedActors?: Readonly<Record<string, DeceasedActorArchiveRecord>> | undefined;
  readonly socialSecrets?: Readonly<Record<string, SecretRecord>> | undefined;
  readonly socialHooks?: Readonly<Record<string, HookRecord>> | undefined;
  readonly bounties?: Readonly<Record<string, BountyRecord>> | undefined;
  readonly households?: Readonly<Record<string, HouseholdRecord>> | undefined;
  readonly activeCampaignEnding?: ActiveCampaignEndingState | undefined;
  readonly completedEndConditionIds?: ReadonlyArray<string> | undefined;
  readonly lineageHistory?: ReadonlyArray<LegacyLineageEntry> | undefined;
  readonly runtimeSpeciesCompatibilityRules?: ReadonlyArray<RuntimeSpeciesCompatibilityRuleEntry> | undefined;
  readonly genealogy?: Readonly<Record<string, GenealogyRecord>> | undefined;
}
