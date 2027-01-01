import type { ComponentType } from '../components.types.ts';
import type { EntityId } from '../game-state.types.ts';
import type { ItemOverlayStoredSpellPayload } from './item_components.types.ts';
import type { InteractionChain } from '../interaction_provenance.types.ts';
import type { Intent } from '../intents/intent.union.ts';
import type { PhaseBlock } from '../campaign/social.ts';
import type { FieldStepHazard } from '../campaign/world.ts';
import type { TrapCaptureProfile } from '../lifecycle.types.ts';
import type { VoxelOffset } from '../../utils/footprint_geometry.ts';

export type CardinalFacing = 'north' | 'south' | 'east' | 'west';

/**
 * Component representing the coordinates and occupied spatial footprint of an entity on the grid.
 */
export interface PositionComponent {
  readonly type: ComponentType.Position;
  readonly x: number;
  readonly y: number;
  readonly z?: number | undefined;
  readonly footprintWidth?: number | undefined;
  readonly footprintHeight?: number | undefined;
  readonly footprintDepth?: number | undefined;
  readonly facing?: CardinalFacing | undefined;
  readonly isSqueezing?: boolean | undefined;
  readonly sizeRankIndex?: number | undefined;
  readonly canShareTile?: boolean | undefined;
  readonly subTileScale?: number | undefined;
  /** Optional relative voxel offsets defining an arbitrary non-rectangular/L-shaped/3D footprint. */
  readonly footprintCells?: ReadonlyArray<VoxelOffset> | undefined;
}

/**
 * Component representing the visual properties of an entity.
 */
export interface RenderableComponent {
  readonly type: ComponentType.Renderable;
  readonly glyph: string;
  readonly fg: string;
  readonly bg: string;
  readonly spriteId?: string;
}

/**
 * Component that makes an entity interactable, holding the list of supported intents.
 */
export interface InteractableComponent {
  readonly type: ComponentType.Interactable;
  readonly intents: ReadonlyArray<Intent>;
  readonly verbs?: ReadonlyArray<string> | undefined;
  readonly defaultVerb?: string | undefined;
  readonly effectId?: string | undefined;
  readonly tags?: ReadonlyArray<string> | undefined;
  readonly used?: boolean | undefined;
}

/**
 * Component representing a hidden trap that triggers when stepped on.
 */
export interface TrapComponent {
  readonly type: ComponentType.Trap;
  readonly triggerId: string;
  readonly triggered: boolean;
  readonly armed?: boolean | undefined;
  readonly triggerCount?: number | undefined;
  readonly cooldownTurns?: number | undefined;
  readonly cooldownUntilTurn?: number | undefined;
  readonly maxActivationsPerTurn?: number | undefined;
  readonly lastTriggeredTurn?: number | undefined;
  readonly turnTriggerCount?: number | undefined;
  readonly canReset?: boolean | undefined;
  readonly resetByEntityId?: EntityId | undefined;
  readonly captureProfile?: TrapCaptureProfile | undefined;
  /** Whether this trap has been discovered by searching or divination. */
  readonly detected?: boolean | undefined;
  /** Optional custom Search DC to detect this trap (falls back to ruleset default if omitted). */
  readonly searchDc?: number | undefined;
  /** Optional custom Disable Device DC to disarm this trap (falls back to ruleset default if omitted). */
  readonly disableDc?: number | undefined;
  /** Optional stored spell payload discharged when a creature triggers a glyph/seal trap. */
  readonly storedSpellPayload?: ItemOverlayStoredSpellPayload | undefined;
}

/**
 * Component holding semantic string tags (e.g., 'undead', 'fire_aligned').
 */
export interface TagsComponent {
  readonly type: ComponentType.Tags;
  readonly tags: ReadonlyArray<string>;
}

/**
 * Component holding mechanical traits (e.g., 'Regeneration', 'Fragile').
 */
export interface TraitsComponent {
  readonly type: ComponentType.Traits;
  readonly traits: ReadonlyArray<string>;
}

/**
 * Component representing a portal to another area.
 */
export interface PortalComponent {
  readonly type: ComponentType.Portal;
  readonly targetAreaId: string;
  readonly targetX?: number | undefined;
  readonly targetY?: number | undefined;
  readonly targetZ?: number | undefined;
  readonly preserveCoords?: boolean | undefined;
}

/**
 * Component marking an entity that has walked off the edge of the map.
 */
export interface EdgeTransitionComponent {
  readonly type: ComponentType.EdgeTransition;
  readonly targetAreaId: string;
}

/**
 * Component marking an entity as persistent (survives map transitions).
 */
export interface PersistentComponent {
  readonly type: ComponentType.Persistent;
}

/**
 * Stores the original ID of the template from which this entity was spawned.
 */
export interface TemplateComponent {
  readonly type: ComponentType.Template;
  readonly templateId: string;
}

/**
 * Component for tracking access state on doors, chests, and containers.
 */
export interface LockComponent {
  readonly type: ComponentType.Lock;
  readonly difficulty: number;
  readonly keyTag?: string | undefined;
  readonly locked: boolean;
  readonly jammed?: boolean | undefined;
  readonly breakable?: boolean | undefined;
}

/**
 * Represents the state of a single quest.
 */
export interface QuestState {
  readonly questId: string;
  readonly status: 'active' | 'completed' | 'failed';
  readonly objectiveProgress: Record<string, number>;
}

/**
 * Tracks active and completed quests for an entity (usually the player).
 */
export interface QuestLogComponent {
  readonly type: ComponentType.QuestLog;
  readonly quests: Readonly<Record<string, QuestState>>;
  readonly activeTriggers?: Readonly<Record<string, ReadonlyArray<string>>>;
}

/**
 * Represents a single instance of damage, containing amounts, source, and tags.
 */
export interface DamageInstance {
  readonly amount: number;
  readonly sourceEntityId?: EntityId | undefined;
  readonly tags: ReadonlyArray<string>;
  readonly interaction?: InteractionChain | undefined;
}

/**
 * Component holding incoming damage events to be processed by the damage system.
 */
export interface DamageComponent {
  readonly type: ComponentType.Damage;
  readonly instances: ReadonlyArray<DamageInstance>;
}

/**
 * Component marking an entity as dead, to be processed by the death system.
 */
export interface DeathComponent {
  readonly type: ComponentType.Death;
  readonly killerId?: EntityId | undefined;
  readonly causeOfDeath?: string | undefined;
  readonly interaction?: InteractionChain | undefined;
}

/**
 * Component tracking villainous mastermind schemes and their phases.
 */
export interface SchemeComponent {
  readonly type: ComponentType.Scheme;
  readonly recipeId: string;
  readonly currentPhase: number;
  readonly activeMinions: ReadonlyArray<EntityId>;
  readonly phases: ReadonlyArray<PhaseBlock>;
  readonly schemeTargetId?: EntityId | undefined;
  readonly isLeaderless?: boolean | undefined;
  readonly conspiracyAwareness?: number | undefined;
}

/**
 * Component representing an agreement/contract between masterminds and minions.
 */
export interface AgreementComponent {
  readonly type: ComponentType.Agreement;
  readonly mastermindId: EntityId;
  readonly agreementId: string;
  readonly leverageUsed: 'money' | 'ideology' | 'coercion' | 'ego';
  readonly targetAreaId?: string | undefined;
  readonly isFulfilled?: boolean | undefined;
}

/**
 * Component marking an item or entity as a discoverable clue.
 */
export interface ClueComponent {
  readonly type: ComponentType.Clue;
  readonly clueId: string;
  readonly text: string;
  readonly implicatesEntityId: EntityId;
}

/**
 * Component representing a hazard field tile or mobile aura/emanation.
 */
export interface FieldComponent {
  readonly type: ComponentType.Field;
  readonly fieldType: string;
  readonly intensity: number;
  readonly duration: number;
  readonly spreadRuleId?: string | undefined;
  readonly anchorEntityId?: EntityId | undefined;
  readonly radiusFt?: number | undefined;
  readonly sourceEntityId?: EntityId | undefined;
  readonly blocksLoS?: boolean | undefined;
  readonly blocksLoE?: boolean | undefined;
  readonly suppressedTags?: ReadonlyArray<string> | undefined;
  readonly movementCostMultiplier?: number | undefined;
  readonly slipperyBalanceDc?: number | undefined;
  readonly triggerSlipOnTurnStart?: boolean | undefined;
  readonly spellId?: string | undefined;
  readonly castId?: string | undefined;
  readonly casterLevel?: number | undefined;
  /** Per-cast save/SR memory keyed by stringified occupant EntityId ('saved' | 'failed' | 'sr_blocked'). */
  readonly auraSaveMemory?: Readonly<Record<string, 'saved' | 'failed' | 'sr_blocked'>> | undefined;
  /** Optional illumination override descriptor for [Light] and [Darkness] fields. */
  readonly illuminationOverride?:
    | {
        readonly level: 'bright' | 'shadowy' | 'darkness';
        readonly spellLevel: number;
        readonly descriptors?: ReadonlyArray<string> | undefined;
        readonly yieldsToDescriptors?: ReadonlyArray<string> | undefined;
      }
    | undefined;
  readonly interaction?: InteractionChain | undefined;
  /** Optional per-field gravity multiplier (`0` = zero-G hover, `< 1` = low-G, `> 1` = high-G). */
  readonly gravityMultiplier?: number | undefined;
  /** Optional declarative cover geometry provided by this field (e.g., Blade Barrier, Wind Wall, Interposing Hand). */
  readonly coverGeometry?: FieldCoverGeometry | undefined;
  /** Optional declarative visual obscurement profile distinguishing natural physical fog from magical visual fog. */
  readonly obscurementProfile?: FieldObscurementProfile | undefined;
  /** Optional declarative interaction/approach wards enforced by the active ruleset cartridge. */
  readonly interactionWards?: ReadonlyArray<FieldInteractionWard> | undefined;
  /** Declarative ward IDs broken on this field when `breakScope: 'ward_only'` applies. */
  readonly brokenWardIds?: ReadonlyArray<string> | undefined;
  /** Optional declarative hazard damage dealt when an actor enters or starts their turn inside this field. */
  readonly hazardDamage?: FieldHazardDamage | undefined;
  /** Optional declarative illusion/divination countermeasure mask carried by this spatial field. */
  readonly illusionMask?: FieldIllusionMask | undefined;
  /** Optional declarative per-step physical or spell-trigger hazard hydrated from `FieldDefinition.stepHazard`. */
  readonly stepHazard?: FieldStepHazard | undefined;
  /** Optional declarative resource-pool surcharge imposed on actors activating matching pools inside this field. */
  readonly inboundResourceSurcharge?: FieldInboundResourceSurcharge | undefined;
}

/** Plain JSON-serializable spatial resource-pool surcharge descriptor attached to a `FieldComponent`. */
export interface FieldInboundResourceSurcharge {
  readonly poolId: string;
  readonly surchargeAmount: number;
  readonly excludeSource?: boolean | undefined;
}

/** Plain JSON-serializable per-entry / per-turn hazard damage descriptor attached to a `FieldComponent`. */
export interface FieldHazardDamage {
  readonly dice: string;
  readonly flatBonus?: number | undefined;
  readonly damageType: string;
  readonly saveType?: 'fort' | 'ref' | 'will' | undefined;
  readonly saveEffect?: 'half' | 'negates' | undefined;
  readonly triggerOn: ReadonlyArray<'enter' | 'turn_start'>;
}

/** Plain JSON-serializable illusion/divination countermeasure mask attached to a `FieldComponent`. */
export interface FieldIllusionMask {
  readonly maskKind: 'false_scrying' | 'aura_mask' | 'sensory_screen' | 'figment_field';
  readonly maskedAuraSchool?: string | undefined;
  readonly willDisbeliefDc?: number | undefined;
  readonly falseSceneSummary?: string | undefined;
}

/** Canonical interaction channels that a declarative ward can gate. */
export type FieldInteractionWardAction = 'melee_contact' | 'attack' | 'targeted_spell' | 'approach';

/** Plain JSON-serializable semantic tag condition attached to a `FieldInteractionWard`. */
export interface FieldInteractionWardCondition {
  readonly selfTagsAll?: ReadonlyArray<string> | undefined;
  readonly selfTagsAny?: ReadonlyArray<string> | undefined;
  readonly selfTagsNone?: ReadonlyArray<string> | undefined;
  readonly targetTagsAll?: ReadonlyArray<string> | undefined;
  readonly targetTagsAny?: ReadonlyArray<string> | undefined;
  readonly targetTagsNone?: ReadonlyArray<string> | undefined;
  readonly effectTagsAll?: ReadonlyArray<string> | undefined;
  readonly effectTagsAny?: ReadonlyArray<string> | undefined;
  readonly effectTagsNone?: ReadonlyArray<string> | undefined;
}

/** Plain JSON-serializable declarative ward carried by a `FieldComponent` across saves. */
export interface FieldInteractionWard {
  readonly id: string;
  readonly gatedActions: ReadonlyArray<FieldInteractionWardAction>;
  readonly condition?: FieldInteractionWardCondition | undefined;
  readonly bypassGate: 'none' | 'save' | 'sr';
  readonly saveType?: 'fort' | 'ref' | 'will' | undefined;
  readonly breaksOnWardedAttack?: boolean | undefined;
  readonly breakScope?: 'entire_effect' | 'ward_only' | undefined;
}

/** Classification of visual obscurement provided by a spatial field or terrain tile. */
export type FieldObscurementKind = 'natural_physical' | 'magical_visual';

/** Declarative visual obscurement profile attached to a `FieldComponent` or `TileDefinition`. */
export interface FieldObscurementProfile {
  readonly kind: FieldObscurementKind;
  /** Distance threshold in feet at or below which `closeRangeConcealmentPercent` applies (default `5`). */
  readonly closeRangeFt?: number | undefined;
  /** Concealment miss chance % within `closeRangeFt` (e.g., `20` for fog/foliage at 5 ft). */
  readonly closeRangeConcealmentPercent: number;
  /** Concealment miss chance % beyond `closeRangeFt` (e.g., `50` for dense fog beyond 5 ft). */
  readonly distantConcealmentPercent: number;
}

/** Canonical cover tier conferred by a tactical spell or terrain field (`B3.12`). */
export type FieldCoverTier = 'none' | 'soft' | 'standard' | 'improved' | 'total';

/** Declarative tactical cover geometry attached to a `FieldComponent` (`B3.12`). */
export interface FieldCoverGeometry {
  readonly coverTier: FieldCoverTier;
  readonly blocksLoE?: boolean | undefined;
  readonly heightFt?: number | undefined;
  readonly coveragePercent?: number | undefined;
  /** When set (e.g., Bigby's Interposing Hand), cover applies specifically against attacks from this attacker. */
  readonly directedAgainstEntityId?: EntityId | undefined;
}

/**
 * Component identifying that an NPC supports dialogue conversations.
 */
export interface DialogueComponent {
  readonly type: ComponentType.Dialogue;
  readonly dialogueId: string;
}

/**
 * Component defining merchant data including inventory, markup, and trade rules.
 */
export interface ShopComponent {
  readonly type: ComponentType.Shop;
  readonly inventory: ReadonlyArray<EntityId>;
  readonly markupMultiplier: number;
  readonly buyTags: ReadonlyArray<string>;
  readonly sellTags: ReadonlyArray<string>;
  readonly supplierHierarchyId?: string | undefined;
  readonly readyCashRemainingBaseUnits?: number | undefined;
  readonly readyCashCapBaseUnits?: number | undefined;
  readonly macroSiteId?: string | undefined;
}

/**
 * Defines a service that can be purchased from an NPC.
 */
export interface ServiceDefinition {
  readonly serviceId: string;
  readonly name: string;
  readonly cost: number;
  readonly effectId: string;
}

/**
 * Component representing services offered by an NPC.
 */
export interface ServicesComponent {
  readonly type: ComponentType.Services;
  readonly services: ReadonlyArray<ServiceDefinition>;
}

/**
 * Component defining the Director's budget modifier and scaling for an area or mastermind.
 */
export interface DirectorBudgetComponent {
  readonly type: ComponentType.DirectorBudget;
  readonly budgetModifier: number;
}

/**
 * Component storing isolated, JSON-serializable ruleset cartridge state on an entity.
 */
export interface RulesetDataComponent {
  readonly type: ComponentType.RulesetData;
  readonly rulesetId: 'classic' | 'dnd35e';
  readonly payload: Readonly<Record<string, unknown>>;
}

/** Canonical Tier 1 surface crossing classification (`bridge`, `rope_line`, `ladder_span`, `frozen_surface`). */
export type CrossingKind = 'bridge' | 'rope_line' | 'ladder_span' | 'frozen_surface';

/**
 * Tier 1 Console world-owned crossing entity spanning a hazardous tile (`deep_water`, `pit`, `chasm`).
 * Traversable symmetrically by players, companions, and monsters; destroying, cutting, or melting
 * the crossing entity immediately drops any non-flying occupants into the underlying hazard tile.
 */
export interface CrossingComponent {
  readonly type: ComponentType.Crossing;
  readonly crossingKind: CrossingKind;
  readonly requiredSkill?: string | undefined;
  readonly skillDc?: number | undefined;
  readonly maxWeightLbs?: number | undefined;
  readonly anchorTileCoords?: ReadonlyArray<{ readonly x: number; readonly y: number }> | undefined;
  readonly durationTurns?: number | undefined;
  readonly interaction?: InteractionChain | undefined;
  /** Relative multi-tile span offsets covered by this crossing surface. */
  readonly spanCells?: ReadonlyArray<VoxelOffset> | undefined;
  /** Rectangular span width in tiles when `spanCells` is omitted (default `1`). */
  readonly spanWidth?: number | undefined;
  /** Rectangular span length in tiles when `spanCells` is omitted (default `1`). */
  readonly spanLength?: number | undefined;
  /** Movement cost multiplier when traversing this crossing (default `1`). */
  readonly traversalCost?: number | undefined;
}

/**
 * Tier 1 Console breath capacity and submersion countdown component for underwater/suffocation survival.
 */
export interface BreathComponent {
  readonly type: ComponentType.Breath;
  readonly remainingTurns: number;
  readonly maxTurns: number;
  readonly isSubmerged: boolean;
}

/**
 * Tier 1 Console dynamic radial or directional cone light source component (torches, lanterns, sunrods).
 * Works symmetrically on world-placed entities and carried/equipped items of players, companions, and NPCs.
 */
export interface LightEmitterComponent {
  readonly type: ComponentType.LightEmitter;
  readonly radiusFt: number;
  readonly shadowyRadiusFt?: number | undefined;
  readonly coneAngleDeg?: number | undefined;
  readonly facing?: CardinalFacing | undefined;
  readonly fuelTurns?: number | undefined;
  readonly maxFuelTurns?: number | undefined;
  readonly isLit: boolean;
  readonly requiresIgnition?: boolean | undefined;
  readonly sourceTag?: string | undefined;
}

/** Canonical object size scale for structural doors, containers, and items. */
export type StructuralObjectSize =
  'fine' | 'diminutive' | 'tiny' | 'small' | 'medium' | 'large' | 'huge' | 'gargantuan' | 'colossal';

/**
 * Tier 1 Console structural durability component for objects, doors, chests, and equipment.
 * Models material hardness, structural hit points, Break DCs, door open/spiked/jammed state,
 * and the non-destructive `ruined: true` state at `0 HP` (repairable via Craft + tools).
 */
export interface StructuralComponent {
  readonly type: ComponentType.Structural;
  readonly materialTag: string;
  readonly hardness: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly breakDc: number;
  readonly objectSize: StructuralObjectSize;
  readonly enhancementBonus?: number | undefined;
  readonly ruined?: boolean | undefined;
  readonly jammed?: boolean | undefined;
  readonly spikedByEntityId?: EntityId | undefined;
  readonly isOpen?: boolean | undefined;
  readonly isDoor?: boolean | undefined;
  readonly storedSpellIds?: ReadonlyArray<string> | undefined;
}

/** Pure JSON-serializable flat metadata value stored on harvests, items, and workshop bills. */
export type PrimitiveMetadataValue = string | number | boolean;

/** Pure JSON-serializable flat metadata record stored on harvests, items, and workshop bills. */
export type PrimitiveMetadataRecord = Readonly<Record<string, PrimitiveMetadataValue>>;

/**
 * Ruleset-agnostic per-yield override stamped on a corpse at spawn time so harvesting emits
 * creature-specific reagents/items without creating hundreds of duplicate template items.
 */
export interface CorpseHarvestYieldOverride {
  readonly yieldTag: string;
  readonly itemId?: string | undefined;
  readonly customName?: string | undefined;
  readonly customDescription?: string | undefined;
  readonly customBaseValue?: number | undefined;
  readonly customCurrencyUnit?: string | undefined;
  readonly extraTags?: ReadonlyArray<string> | undefined;
  readonly harvestMetadata?: PrimitiveMetadataRecord | undefined;
}

/**
 * Tier 1 Console decaying physical corpse component dropped by slain corporeal actors.
 * Supports harvesting (`harvestableTags`), necromancy husk consumption, and fire denial symmetrically.
 */
export interface CorpseComponent {
  readonly type: ComponentType.Corpse;
  readonly sourceEntityId?: EntityId | undefined;
  readonly sourceTemplateId: string;
  /** Original creature race ID used to animate the corpse's true base form. */
  readonly sourceRaceId?: string | undefined;
  readonly creatureName: string;
  readonly creatureType?: string | undefined;
  /** Turn timestamp when this corpse was created (used for recency checks such as Zombie vs Skeleton). */
  readonly diedAtTurn?: number | undefined;
  readonly decayTurn: number;
  readonly harvestableTags: ReadonlyArray<string>;
  readonly harvestedTags?: ReadonlyArray<string> | undefined;
  /** Optional per-yield-tag ruleset overrides captured when the corpse was spawned. */
  readonly harvestYieldOverrides?: Readonly<Record<string, CorpseHarvestYieldOverride>> | undefined;
  /** Turn timestamp when Speak with Dead last communed with this corpse (7-day RAW cooldown, `M221A`). */
  readonly lastSpokenWithTurn?: number | undefined;
}

/**
 * Tier 1 Console deity/patron piety and taboo ledger component interacting with shrines and altars.
 */
export interface ReligionComponent {
  readonly type: ComponentType.Religion;
  readonly deityOrPatronId: string;
  readonly favorScore: number;
  readonly penanceDebt: number;
  readonly taboosViolated: ReadonlyArray<string>;
  /** Turn timestamp of the actor's most recent prayer divine aid intervention (`M209`). */
  readonly lastPrayerInterventionTurn?: number | undefined;
  /** Turn timestamp of the actor's most recent rival altar takeover/conversion (`M209`). */
  readonly lastAltarTakeoverTurn?: number | undefined;
  /** Historical patron deity/philosophy IDs abandoned via apostasy (`M209`). */
  readonly formerDeityIds?: ReadonlyArray<string> | undefined;
  /** Active divine wrath expiration turn keyed by offended deity ID (`M209`). */
  readonly wrathUntilTurnByDeity?: Readonly<Record<string, number>> | undefined;
}

/**
 * Tier 1 Console active disguise and faction identity mask component.
 * Suppresses baseline faction hostility until `suspicion` reaches `maxSuspicion` via close observation or contradictory actions.
 */
export interface IdentityMaskComponent {
  readonly type: ComponentType.IdentityMask;
  readonly disguisedAsFactionId: string;
  readonly disguisedAsRaceId?: string | undefined;
  readonly disguiseCheckTotal: number;
  readonly suspicion: number;
  readonly maxSuspicion: number;
  /** Persistent alias identifier isolating disguised crimes/bounties until exposed or blown (`M208`). */
  readonly aliasId?: string | undefined;
  readonly aliasDisplayName?: string | undefined;
}
