import type {
  ActorComponent,
  AIComponent,
  AttitudeComponent,
  ChronicleComponent,
  CohortOriginComponent,
  ControllerLinkComponent,
  DelayedDamageBufferComponent,
  FactionComponent,
  FighterComponent,
  GodModeComponent,
  HungerComponent,
  HusbandryComponent,
  IdentityComponent,
  InteractionScoreComponent,
  LaborProfileComponent,
  LifeCycleComponent,
  MemoryComponent,
  NeedsComponent,
  NemesisComponent,
  PlayerComponent,
  PointAllocationComponent,
  PreferencesComponent,
  ResourcePoolComponent,
  ScheduleComponent,
  SocialGraphComponent,
  StatusEffectsComponent,
  TacticalDeckComponent,
  TacticalDoctrineComponent,
  InvariantTrackComponent,
  AmbitionComponent,
  WoundComponent
} from './components/actor_components.types.ts';
import type {
  CoatingComponent,
  EquipmentComponent,
  InventoryComponent,
  ItemComponent,
  PropertyOverlayComponent,
  ItemLegacyComponent
} from './components/item_components.types.ts';
import type {
  AgreementComponent,
  BreathComponent,
  ClueComponent,
  CorpseComponent,
  CrossingComponent,
  DamageComponent,
  DeathComponent,
  DialogueComponent,
  DirectorBudgetComponent,
  EdgeTransitionComponent,
  FieldComponent,
  IdentityMaskComponent,
  InteractableComponent,
  LightEmitterComponent,
  LockComponent,
  PersistentComponent,
  PortalComponent,
  PositionComponent,
  QuestLogComponent,
  ReligionComponent,
  RenderableComponent,
  RulesetDataComponent,
  SchemeComponent,
  ServicesComponent,
  ShopComponent,
  StructuralComponent,
  TagsComponent,
  TemplateComponent,
  TraitsComponent,
  TrapComponent
} from './components/world_components.types.ts';
export type { InteractionChain, InteractionFrame, InteractionFrameKind } from './interaction_provenance.types.ts';

// Re-export Actor Components & Types (AGENTS.md Rule 8 & 15)
export type {
  PlayerComponent,
  FlightManeuverability,
  MovementModes,
  ActorComponent,
  GodModeComponent,
  ActorVitalityState,
  FighterComponent,
  AIAlertnessState,
  UtilityConsiderationTrace,
  UtilityBehaviorTrace,
  UtilityDecisionSnapshot,
  AIComponent,
  HungerComponent,
  FactionComponent,
  BoundPlaceAnchor,
  ScheduleBlockSpec,
  ScheduleComponent
} from './components/actor_components.types.ts';
export type {
  StatusEffectPolarity,
  ActiveStatusModifierCondition,
  ActiveStatusModifierEntry,
  ActiveStatusAuraAnchor,
  ActiveStatusContingency,
  ActiveStatusDischargePayload,
  ActiveStatusBreathModeDescriptor,
  ActiveStatusOngoingBurn,
  ActiveStatusDeclaredRollBonus,
  ActiveStatusTriggerRelease,
  ActiveStatusAbilityDamageAbsorption,
  ActiveStatusDecoyPool,
  ActiveStatusMovementStepDamage,
  IllusionMaskKind,
  ActiveStatusIllusionMask,
  ActiveStatusNaturalWeaponGrant,
  ActiveStatusFreeMetamagicGrant,
  ActiveStatusExpireStoredPhaseAbilityLoss,
  ActiveStatusEffect,
  StatusEffectExpiryReason,
  ExpiredStatusEffectRecord,
  StatusProgressionStageKind,
  StatusTreatmentBonus,
  StatusProgressionState,
  StatusEffectsComponent,
  AttitudeTier,
  AttitudeComponent,
  IdentityComponent,
  Thought,
  KnowledgeItem,
  RumorItem,
  MemoryComponent,
  ActorDeathDisposition,
  OpinionModifierEntry,
  BondSlotRecord,
  DeceasedSocialTargetRecord,
  SocialInsightDiscoverySource,
  DiscoveredSocialInsightRecord,
  TemporaryAttitudeShiftRecord,
  DirectedSocialEdge,
  SocialGraphComponent,
  ChronicleEvent,
  ChronicleComponent,
  NemesisComponent,
  InteractionScoreComponent,
  CompanionStance,
  ControllerLinkRole,
  ControllerLinkComponent,
  SummonControlLossPolicy,
  HusbandryComponent,
  LifeCycleComponent,
  ResourceRefreshCycle,
  ResourcePoolEntry,
  ActorHealingRateProjection,
  ResourcePoolComponent,
  WeaponGripMode,
  ImmediateReactionTrigger,
  ImmediateReactionPolicyMode,
  ImmediateReactionPolicy,
  StealthStanceState,
  StanceSubsumptionAuraState,
  StanceSubsumptionState,
  FeaturePhaseState,
  TacticalDoctrineComponent,
  MoodTier,
  InspirationKind,
  MentalBreakKind,
  ActiveInspirationState,
  ActiveMentalBreakState,
  CanonicalNeedId,
  NeedMeterState,
  NeedsComponent,
  ActiveLaborJobState,
  LaborProfileComponent,
  TacticalDeckRefreshPolicy,
  TacticalDeckState,
  TacticalDeckComponent,
  PointAllocationPoolState,
  PointAllocationComponent,
  DelayedDamageHealPriority,
  DelayedDamageBufferComponent,
  PreferencesComponent,
  InvariantConditionRule,
  InvariantTrackEntry,
  InvariantTrackComponent,
  AmbitionComponent,
  CohortOriginComponent,
  WoundEntry,
  WoundComponent
} from './components/actor_components.types.ts';
export { VALID_INVARIANT_CONDITION_RULES } from './components/actor_components.types.ts';

// Re-export Item & Equipment Components & Types
export { toItemInstanceId } from './components/item_components.types.ts';
export type {
  ItemInstanceId,
  AttachedItemEffectRecord,
  ItemOverlayTriggerDescriptor,
  ItemOverlayStoredSpellPayload,
  ItemOverlayEntry,
  ActivationBudgetState,
  ItemComponent,
  ItemCoatingOverride,
  CoatingComponent,
  InventoryComponent,
  EquipmentSlotInstance,
  EquipmentComponent,
  PropertyOverlayLayer,
  PropertyOverlayComponent,
  ItemLegacyTrackState,
  ItemLegacyBondRecord,
  ItemLegacyDurabilityProfile,
  ItemLegacyComponent
} from './components/item_components.types.ts';

// Re-export World & Narrative Components & Types
export type {
  CardinalFacing,
  PositionComponent,
  RenderableComponent,
  InteractableComponent,
  TrapComponent,
  TagsComponent,
  TraitsComponent,
  PortalComponent,
  EdgeTransitionComponent,
  PersistentComponent,
  TemplateComponent,
  LockComponent,
  QuestState,
  QuestLogComponent,
  DamageInstance,
  DamageComponent,
  DeathComponent,
  SchemeComponent,
  AgreementComponent,
  ClueComponent,
  FieldCoverTier,
  FieldCoverGeometry,
  FieldObscurementKind,
  FieldObscurementProfile,
  FieldHazardDamage,
  FieldIllusionMask,
  FieldInteractionWardAction,
  FieldInteractionWardCondition,
  FieldInteractionWard,
  FieldComponent,
  DialogueComponent,
  ShopComponent,
  ServiceDefinition,
  ServicesComponent,
  DirectorBudgetComponent,
  RulesetDataComponent,
  CrossingKind,
  CrossingComponent,
  BreathComponent,
  LightEmitterComponent,
  StructuralObjectSize,
  StructuralComponent,
  PrimitiveMetadataValue,
  PrimitiveMetadataRecord,
  CorpseHarvestYieldOverride,
  CorpseComponent,
  ReligionComponent,
  IdentityMaskComponent
} from './components/world_components.types.ts';

/**
 * Enum defining the types of components available in the Entity-Component-System.
 */
export const enum ComponentType {
  Position = 'Position',
  Renderable = 'Renderable',
  Coating = 'Coating',
  Player = 'Player',
  Actor = 'Actor',
  Interactable = 'Interactable',
  GodMode = 'GodMode',
  Fighter = 'Fighter',
  AI = 'AI',
  Item = 'Item',
  Inventory = 'Inventory',
  Equipment = 'Equipment',
  StatusEffects = 'StatusEffects',
  Faction = 'Faction',
  Hunger = 'Hunger',
  Trap = 'Trap',
  Tags = 'Tags',
  Traits = 'Traits',
  Portal = 'Portal',
  EdgeTransition = 'EdgeTransition',
  Persistent = 'Persistent',
  Memory = 'Memory',
  QuestLog = 'QuestLog',
  Template = 'Template',
  Damage = 'Damage',
  Death = 'Death',
  Scheme = 'Scheme',
  Agreement = 'Agreement',
  Clue = 'Clue',
  Lock = 'Lock',
  Field = 'Field',
  Dialogue = 'Dialogue',
  Attitude = 'Attitude',
  Identity = 'Identity',
  Chronicle = 'Chronicle',
  Shop = 'Shop',
  Services = 'Services',
  Nemesis = 'Nemesis',
  InteractionScore = 'InteractionScore',
  DirectorBudget = 'DirectorBudget',
  RulesetData = 'RulesetData',
  PropertyOverlay = 'PropertyOverlay',
  ControllerLink = 'ControllerLink',
  ResourcePool = 'ResourcePool',
  TacticalDoctrine = 'TacticalDoctrine',
  Crossing = 'Crossing',
  Breath = 'Breath',
  LightEmitter = 'LightEmitter',
  Structural = 'Structural',
  Corpse = 'Corpse',
  Religion = 'Religion',
  IdentityMask = 'IdentityMask',
  Needs = 'Needs',
  LaborProfile = 'LaborProfile',
  TacticalDeck = 'TacticalDeck',
  DelayedDamageBuffer = 'DelayedDamageBuffer',
  PointAllocation = 'PointAllocation',
  InvariantTrack = 'InvariantTrack',
  Preferences = 'Preferences',
  Schedule = 'Schedule',
  SocialGraph = 'SocialGraph',
  Husbandry = 'Husbandry',
  LifeCycle = 'LifeCycle',
  Ambition = 'Ambition',
  ItemLegacy = 'ItemLegacy',
  CohortOrigin = 'CohortOrigin',
  Wound = 'Wound'
}

/**
 * Discriminated union of all component types in the game.
 */
export type Component =
  | PositionComponent
  | RenderableComponent
  | PlayerComponent
  | ActorComponent
  | InteractableComponent
  | GodModeComponent
  | FighterComponent
  | AIComponent
  | ItemComponent
  | InventoryComponent
  | EquipmentComponent
  | StatusEffectsComponent
  | FactionComponent
  | HungerComponent
  | TrapComponent
  | TagsComponent
  | TraitsComponent
  | PortalComponent
  | EdgeTransitionComponent
  | PersistentComponent
  | TemplateComponent
  | MemoryComponent
  | QuestLogComponent
  | DamageComponent
  | DeathComponent
  | SchemeComponent
  | AgreementComponent
  | ClueComponent
  | LockComponent
  | FieldComponent
  | CoatingComponent
  | DialogueComponent
  | AttitudeComponent
  | IdentityComponent
  | ChronicleComponent
  | ShopComponent
  | ServicesComponent
  | NemesisComponent
  | InteractionScoreComponent
  | DirectorBudgetComponent
  | RulesetDataComponent
  | PropertyOverlayComponent
  | ControllerLinkComponent
  | ResourcePoolComponent
  | TacticalDoctrineComponent
  | CrossingComponent
  | BreathComponent
  | LightEmitterComponent
  | StructuralComponent
  | CorpseComponent
  | ReligionComponent
  | IdentityMaskComponent
  | NeedsComponent
  | LaborProfileComponent
  | TacticalDeckComponent
  | DelayedDamageBufferComponent
  | PointAllocationComponent
  | InvariantTrackComponent
  | PreferencesComponent
  | ScheduleComponent
  | SocialGraphComponent
  | HusbandryComponent
  | LifeCycleComponent
  | AmbitionComponent
  | ItemLegacyComponent
  | CohortOriginComponent
  | WoundComponent;
