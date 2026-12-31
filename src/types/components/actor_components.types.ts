import type { FriendlyFireDisposition } from '../../constants/friendly_fire.constants.ts';
import type { ComponentType } from '../components.types.ts';
import type { EntityId } from '../game-state.types.ts';
import type { InteractionChain } from '../interaction_provenance.types.ts';
import type { LaborKind, VoxelCoord } from '../colony.types.ts';
import type { UtilityConsiderationKind, WeekdayKind } from '../../constants/schedule.constants.ts';
import type { DeedReactionRule } from '../campaign/social.ts';
import type { CompanionGambitRule, MountCoverMode, MountSaddleKind } from '../command_authority.types.ts';
import type { EggIncubationRecord, GestationRecord } from '../lifecycle.types.ts';
import type { HusbandryProfile } from '../campaign/settlement.ts';
import type { ActivationBudgetState } from './item_components.types.ts';

/**
 * Tag component indicating that the entity is the player.
 */
export interface PlayerComponent {
  readonly type: ComponentType.Player;
}

/**
 * Maneuverability rating for flying creatures in D&D 3.5e.
 */
export type FlightManeuverability = 'clumsy' | 'poor' | 'average' | 'good' | 'perfect';

/**
 * Multi-mode movement speeds for creatures (land, burrow, climb, fly, swim).
 */
export interface MovementModes {
  readonly land: number;
  readonly burrow?: number | undefined;
  readonly climb?: number | undefined;
  readonly fly?: number | undefined;
  readonly swim?: number | undefined;
  readonly maneuverability?: FlightManeuverability | undefined;
  /** Semantic terrain categories whose difficult-terrain penalty is ignored by this actor (e.g. `natural_undergrowth`, `snow_ice`). */
  readonly ignoreDifficultTerrainTags?: ReadonlyArray<string> | undefined;
}

/**
 * Component indicating the entity takes turns in the scheduler.
 */
export interface ActorComponent {
  readonly type: ComponentType.Actor;
  readonly speed: number;
  readonly movementModes?: MovementModes | undefined;
  /** Energy accumulated since the actor's last 100-energy full-round turn-start tick. */
  readonly rtwpRoundEnergyElapsed?: number | undefined;
  /** Canonical language IDs spoken and understood by this actor (Console Tier 1 default: `['common']`). */
  readonly languages?: ReadonlyArray<string> | undefined;
  /** Primary spoken language ID used when rendering dialogue trees without an explicit node override. */
  readonly primaryLanguage?: string | undefined;
  /** Keyed activation budgets for innate or class-like actor abilities (`M219`). */
  readonly abilityActivationBudgets?: Readonly<Record<string, ActivationBudgetState>> | undefined;
  /** Console turn-window tracking: whether this actor acted/moved during its current active turn. */
  readonly actedThisTurn?: boolean | undefined;
  /** Console turn-window tracking: whether multi-step intra-turn movement is currently in progress. */
  readonly movementInProgress?: boolean | undefined;
  /** Console turn-window tracking: cumulative turn energy spent during current active turn. */
  readonly energySpentThisTurn?: number | undefined;
  /** Explicit literacy override (`true` disables reading written scripts even when fluent in spoken language). */
  readonly illiterate?: boolean | undefined;
}

/**
 * Component indicating the entity takes no damage (cheat).
 */
export interface GodModeComponent {
  readonly type: ComponentType.GodMode;
}

/** Canonical Tier 1 vitality states for downed, dying, stable, and dead actors (`M219`). */
export type ActorVitalityState = 'alive' | 'dying' | 'stable' | 'dead';

/**
 * Component representing the combat stats of an entity.
 */
export interface FighterComponent {
  readonly type: ComponentType.Fighter;
  readonly maxHp: number;
  readonly hp: number;
  readonly attack: number;
  readonly defense: number;
  readonly xp: number;
  readonly level: number;
  readonly xpGiven: number;
  readonly vitalityState?: ActorVitalityState | undefined;
  readonly deathThresholdHp?: number | undefined;
  readonly downedKillerId?: EntityId | undefined;
  readonly downedCauseOfDeath?: string | undefined;
}

/** Canonical Tier 1 acoustic alertness states for AI actors. */
export type AIAlertnessState = 'unaware' | 'suspicious' | 'alerted';

/** Trace entry capturing one evaluated consideration inside a Utility AI decision snapshot. */
export interface UtilityConsiderationTrace {
  readonly kind: UtilityConsiderationKind | string;
  readonly rawInput: number;
  readonly curvedScore: number;
  readonly weight: number;
}

/** Trace entry capturing one candidate behavior score during a Utility AI tick. */
export interface UtilityBehaviorTrace {
  readonly behaviorId: string;
  readonly finalScore: number;
  readonly baseScore: number;
  readonly hysteresisApplied: number;
  readonly considerations: ReadonlyArray<UtilityConsiderationTrace>;
}

/** Transient per-turn AI telemetry snapshot exposed in Debug Overlay and stripped on save. */
export interface UtilityDecisionSnapshot {
  readonly turn: number;
  readonly chosenBehaviorId: string;
  readonly activeActivityId?: string | undefined;
  readonly candidates: ReadonlyArray<UtilityBehaviorTrace>;
}

/**
 * Component representing the AI behavior profile of an entity.
 */
export interface AIComponent {
  readonly type: ComponentType.AI;
  readonly profileId: string;
  readonly aggroRadius?: number;
  readonly wanders?: boolean;
  /** Map of effectId or ability name to remaining turns on cooldown */
  readonly cooldowns?: Readonly<Record<string, number>>;
  /** Acoustic alertness tier driven by sound ripples and detection checks. */
  readonly alertnessState?: AIAlertnessState | undefined;
  /** Last heard noise coordinate the AI is investigating when suspicious/alerted. */
  readonly lastHeardPos?: { readonly x: number; readonly y: number } | undefined;
  /** Turns remaining before alertness steps down toward unaware. */
  readonly alertnessDecayTurns?: number | undefined;
  /** Per-Z-level acoustic alertness intensity (`0..100`) mapped by discrete Z-stratum. */
  readonly alertnessByLevel?: Readonly<Record<number, number>> | undefined;
  /** Previously executed AI behavior ID used for Utility AI hysteresis smoothing. */
  readonly lastBehaviorId?: string | undefined;
  /** Persisted latest Utility AI evaluation breakdown for inspection and cross-session continuity. */
  readonly lastUtilitySnapshot?: UtilityDecisionSnapshot | undefined;
  /** Per-actor tactical attitude toward risking ally or self harm. */
  readonly friendlyFireDisposition?: FriendlyFireDisposition | undefined;
}

/**
 * Component representing an entity's hunger state.
 */
export interface HungerComponent {
  readonly type: ComponentType.Hunger;
  readonly satiation: number;
  /** Last net satiation restored when consuming a food item or routine meal. */
  readonly lastConsumedContribution?: number | undefined;
  /** Cumulative count of spoiled rations consumed during recent turns. */
  readonly spoiledStacks?: number | undefined;
  /** Last global turn on which periodic starvation damage was applied. */
  readonly lastStarvationDamageTurn?: number | undefined;
}

/**
 * Component representing the faction an entity belongs to.
 */
export interface FactionComponent {
  readonly type: ComponentType.Faction;
  readonly factionId: string;
}

/**
 * Polarity classification for active status effects and ruleset buffs/debuffs.
 */
export type StatusEffectPolarity = 'buff' | 'debuff' | 'mixed' | 'neutral';

/** Declarative semantic tag filter evaluated when a discharged bonus applies. */
export interface ActiveStatusModifierCondition {
  readonly selfTagsAll?: ReadonlyArray<string> | undefined;
  readonly selfTagsAny?: ReadonlyArray<string> | undefined;
  readonly effectTagsAll?: ReadonlyArray<string> | undefined;
  readonly effectTagsAny?: ReadonlyArray<string> | undefined;
  readonly targetTagsAll?: ReadonlyArray<string> | undefined;
  readonly targetTagsAny?: ReadonlyArray<string> | undefined;
}

/** Serializable numeric modifier payload carried by a status effect or dischargeable buff. */
export interface ActiveStatusModifierEntry {
  readonly id?: string | undefined;
  readonly targetStat: string;
  readonly value: number;
  readonly bonusType: string;
  readonly sourceId?: string | undefined;
  readonly sourcePath?: string | undefined;
  readonly origin?: string | undefined;
  readonly condition?: ActiveStatusModifierCondition | undefined;
}

/**
 * Spatial aura anchor metadata tying an `ActiveStatusEffect`'s lifecycle to an emitter's proximity.
 * Supports pure continuous auras (`lingerRoundsOnExit === 0`) and lingering auras (`lingerRoundsOnExit > 0`, e.g., Bard songs).
 */
export interface ActiveStatusAuraAnchor {
  readonly anchorEntityId: EntityId;
  readonly auraId: string;
  readonly radiusFt: number;
  readonly requireAnchorConscious?: boolean | undefined;
  readonly requireLineOfSight?: boolean | undefined;
  readonly requiredAnchorStatusId?: string | undefined;
  /** `0` = continuous aura (drops immediately on exit); `N > 0` = lingers `N` rounds after leaving or anchor loss. */
  readonly lingerRoundsOnExit: number;
  /** Active countdown once the anchor condition breaks; cleared if the actor re-enters before expiry. */
  readonly exitCountdownRemaining?: number | undefined;
}

/** Declarative contingency watcher stored on an active status effect (e.g. Fortunate Fate). */
export interface ActiveStatusContingency {
  readonly trigger: 'on_lethal_hp_threshold';
  readonly healPerCl?: number | undefined;
  readonly healCap?: number | undefined;
  readonly flatHeal?: number | undefined;
  readonly cureConditionIds?: ReadonlyArray<string> | undefined;
  readonly consumesStatus: boolean;
}

/** Declarative dischargeable buff payload stored on an active status effect (e.g. Visions of the Future, Divine Insight). */
export interface ActiveStatusDischargePayload {
  readonly triggerWindows: ReadonlyArray<ImmediateReactionTrigger>;
  readonly durationRoundsAfterDischarge: number;
  readonly actionCost: 'immediate' | 'free';
  readonly grantedModifiers: ReadonlyArray<ActiveStatusModifierEntry>;
  readonly grantedTags?: ReadonlyArray<string> | undefined;
}

/** Serializable breath weapon profile granted temporarily by an active status effect. */
export interface ActiveStatusBreathModeDescriptor {
  readonly modeId: string;
  readonly name: string;
  readonly shape: 'cone' | 'line';
  readonly baseRangeFt: number;
  readonly damageTypes: ReadonlyArray<string>;
  readonly dieType: 'd4' | 'd6' | 'd8' | 'd10' | 'd12';
  readonly diceCountOverride?: number | undefined;
  readonly saveType: 'ref' | 'fort' | 'will';
  readonly saveEffect: 'half' | 'negates';
  readonly rechargeDice?: string | undefined;
  readonly dcOverride?: number | undefined;
  readonly applyConditionId?: string | undefined;
  readonly conditionDurationDice?: string | undefined;
  readonly usagePoolId?: string | undefined;
}

/** Serializable per-turn ongoing burn rider on an active status effect (e.g. catch-on-fire or clinging breath). */
export interface ActiveStatusOngoingBurn {
  readonly damageDice: string;
  readonly damageType: string;
}

/** Serializable 1-use armed roll bonus payload stored on `ActiveStatusEffect` (e.g. *Servant of the Heavens*, *Guidance*). */
export interface ActiveStatusDeclaredRollBonus {
  readonly eligibleRollKinds: ReadonlyArray<string>;
  readonly bonusValue: number;
  readonly bonusType: string;
  readonly requiredSelfTagsAll?: ReadonlyArray<string> | undefined;
  readonly requiresConductPredicate?: 'exalted' | 'good' | 'lawful' | undefined;
}

/**
 * An instance of a status effect applied to an entity.
 */
/** Generic stage identifiers for Tier 1 multi-stage timed status progressions. */
export type StatusProgressionStageKind =
  'initial_pending' | 'incubating' | 'secondary_pending' | 'repeating' | 'recovered';

/** Situation-specific roll bonus granted by treatment (e.g. medical skill or antidote) until consumed. */
export interface StatusTreatmentBonus {
  readonly value: number;
  readonly bonusType: string;
  readonly remainingUses: number;
  readonly providerEntityId?: EntityId | undefined;
}

/** Declarative delayed condition save descriptor routed through `StatusProgressionState`. */
export interface StatusDelayedConditionDescriptor {
  readonly saveType: 'fort' | 'ref' | 'will';
  readonly conditionId: string;
}

/**
 * Pure JSON-serializable multi-stage progression state stored inside `ActiveStatusEffect`
 * for timed diseases, poisons, ravages, or custom multi-stage conditions.
 */
export interface StatusProgressionState {
  readonly kind: string;
  readonly payloadId: string;
  readonly stage: StatusProgressionStageKind;
  readonly stageIndex: number;
  readonly turnsUntilNextCheck: number;
  readonly intervalTurns?: number | undefined;
  readonly consecutiveSuccesses: number;
  readonly totalSuccesses: number;
  readonly recoverySavesRequired?: number | undefined;
  readonly maxStages?: number | undefined;
  readonly overrideDc?: number | undefined;
  readonly dcEscalationOffset?: number | undefined;
  readonly origin?: 'ex' | 'su' | 'sp' | undefined;
  readonly deliveryVector?: string | undefined;
  readonly treatmentSaveBonus?: StatusTreatmentBonus | undefined;
  readonly lockedByTags?: ReadonlyArray<string> | undefined;
  readonly isHiddenUntilOnset?: boolean | undefined;
  readonly diagnosed?: boolean | undefined;
  readonly asymptomaticCarrier?: boolean | undefined;
  readonly interruptsTimeSkip?: boolean | undefined;
  readonly lastCheckTurn?: number | undefined;
  readonly lastOutcome?: 'failed' | 'saved' | 'onset' | 'treated' | undefined;
  readonly lastInterruptReason?: string | undefined;
  readonly delayedCondition?: StatusDelayedConditionDescriptor | undefined;
  /** Optional normalized quality tokens merged from definition and item instance (e.g. Dragon #322). */
  readonly qualities?: ReadonlyArray<string> | undefined;
  /** Optional gripping degree (`1..5`) requiring N consecutive daily saves before natural healing resumes. */
  readonly grippingDegree?: number | undefined;
  /** Optional remaining 1-touch contact transfer charges (decremented to `0` after transfer). */
  readonly contagiousChargesRemaining?: number | undefined;
  /** When true, failed periodic saves reset recovery progress without re-dealing secondary damage. */
  readonly suppressPeriodicDamage?: boolean | undefined;
}

/**
 * Active instance of a timed or permanent status effect attached to an entity.
 */
export interface ActiveStatusEffect {
  readonly effectId: string;
  /** Canonical `campaign.status` key when `effectId` is an instance-unique key (e.g. stacked poison doses). */
  readonly baseStatusId?: string | undefined;
  readonly duration: number;
  readonly sourceEntityId?: EntityId;
  readonly elapsedTurns?: number | undefined;
  readonly secondaryResolved?: boolean | undefined;
  readonly interaction?: InteractionChain | undefined;
  readonly displayName?: string | undefined;
  readonly summary?: string | undefined;
  readonly polarity?: StatusEffectPolarity | undefined;
  readonly color?: string | undefined;
  readonly sourcePath?: string | undefined;
  readonly casterLevel?: number | undefined;
  readonly linkedConditionId?: string | undefined;
  readonly grantedTags?: ReadonlyArray<string> | undefined;
  readonly isPermanent?: boolean | undefined;
  readonly breakOnHitSourceEntityId?: EntityId | undefined;
  readonly contingency?: ActiveStatusContingency | undefined;
  readonly dischargePayload?: ActiveStatusDischargePayload | undefined;
  readonly dynamicEnergyResistances?: Readonly<Record<string, number>> | undefined;
  readonly remainingTurnLevels?: number | undefined;
  readonly modalRequiredStanceTag?: string | undefined;
  readonly expireTurningWhenDepleted?: boolean | undefined;
  readonly modalSpellId?: string | undefined;
  readonly activeModeId?: string | undefined;
  readonly grantedBreathModes?: ReadonlyArray<ActiveStatusBreathModeDescriptor> | undefined;
  readonly ongoingBurn?: ActiveStatusOngoingBurn | undefined;
  /** Armed 1-use declared bonus payload consumed on the actor's next matching roll. */
  readonly declaredRollBonus?: ActiveStatusDeclaredRollBonus | undefined;
  /** Depleting energy absorption pools keyed by damage type (e.g. `fire: 30`). */
  readonly energyAbsorptionRemaining?: Readonly<Record<string, number>> | undefined;
  /** Generic Console multi-stage progression schedule. */
  readonly progressionState?: StatusProgressionState | undefined;
  /** Whether the creator/bearer may dismiss this status effect manually (Gap 25). */
  readonly dismissible?: boolean | undefined;
  /** Remaining expendable charges for charge-gated effects (Gap 25). */
  readonly remainingCharges?: number | undefined;
  /** Maximum charges restored upon `chargeRefreshCycle` (Gap 25). */
  readonly maxCharges?: number | undefined;
  /** Lifecycle refresh cadence resetting `remainingCharges` back to `maxCharges` (Gap 25). */
  readonly chargeRefreshCycle?: ResourceRefreshCycle | undefined;
  /** Declarative trigger-release payload fired on matching event windows (Gap 25). */
  readonly triggerRelease?: ActiveStatusTriggerRelease | undefined;
  /** Anchor entity that must remain visible to keep this effect frozen without expiring (Gap 4). */
  readonly sightAnchoredToEntityId?: EntityId | undefined;
  /** Rounds remaining after sight to `sightAnchoredToEntityId` is lost (Gap 4). */
  readonly afterSightLostRounds?: number | undefined;
  /** Active countdown once sight to `sightAnchoredToEntityId` has been lost (Gap 4). */
  readonly sightLostRemainingRounds?: number | undefined;
  /** Optional reactive affliction payload triggered when a matching spell/power targets this actor. */
  readonly reactiveAfflictionId?: string | undefined;
  /** Optional DC override for `reactiveAfflictionId`. */
  readonly reactiveAfflictionDc?: number | undefined;
  /** Optional follow-up condition ID applied when this status expires naturally (e.g., post-rage fatigue). */
  readonly onExpireConditionId?: string | undefined;
  /** Optional duration in rounds for `onExpireConditionId` when applied. */
  readonly onExpireDurationRounds?: number | undefined;
  /** If the bearer has ANY of these semantic tags upon expiry, `onExpireConditionId` is suppressed. */
  readonly onExpireSuppressedByTags?: ReadonlyArray<string> | undefined;
  /** Optional pre-rolled check result that may replace a saving throw total when matching `saveReplacementEffectTagsAny` (e.g. Countersong). */
  readonly saveReplacementRoll?: number | undefined;
  /** Effect tags qualifying a saving throw to substitute `saveReplacementRoll` if higher. */
  readonly saveReplacementEffectTagsAny?: ReadonlyArray<string> | undefined;
  /** Spatial aura anchor tying this effect's lifecycle to an emitter's radius (continuous or lingering on exit). */
  readonly auraAnchor?: ActiveStatusAuraAnchor | undefined;
  /** Inline typed modifiers projected directly into ruleset stat evaluation without requiring a separate `campaign.status` entry. */
  readonly grantedModifiers?: ReadonlyArray<ActiveStatusModifierEntry> | undefined;
  /** Signed temporary shift in chronological age (years) projected non-destructively in Horizon 3. */
  readonly ageYearsDelta?: number | undefined;
  /** Signed temporary shift in life-stage / progression-tier index projected non-destructively in Horizon 3. */
  readonly ageStageOffset?: number | undefined;
  /** Tracked temporary HP granted by this status effect so expiry cleans up any unexpended portion. */
  readonly grantedTempHpAmount?: number | undefined;
  /** Depleting pool absorbing incoming ability damage (e.g. *Body Ward*: 5 pts of Str/Dex/Con damage). */
  readonly abilityDamageAbsorptionRemaining?: ActiveStatusAbilityDamageAbsorption | undefined;
  /** Declarative ward IDs broken on this status (for `breakScope: 'ward_only'` spells like *Protection from Evil*). */
  readonly brokenWardIds?: ReadonlyArray<string> | undefined;
  /** When true, initiating a hostile attack or targeted hostile spell immediately breaks and revokes this status. */
  readonly breaksOnHostileAction?: boolean | undefined;
  /** Serializable illusory decoy pool attached to this status (e.g. *Mirror Image*, *Mislead*, *Project Image*). */
  readonly decoyPool?: ActiveStatusDecoyPool | undefined;
  /** Serializable damage triggered whenever the afflicted actor moves a tactical step (e.g. *Bloodbriars*). */
  readonly onMovementStepDamage?: ActiveStatusMovementStepDamage | undefined;
  /** Serializable divination/aura masking descriptor attached to this status (e.g. *False Vision*, *Magic Aura*, *Screen*). */
  readonly illusionMask?: ActiveStatusIllusionMask | undefined;
  /** When true, this status effect is automatically removed once the bearer is healed to full HP. */
  readonly clearOnFullHp?: boolean | undefined;
  /** Optional host entity ID whose footprint this actor is permitted to share (e.g. underfoot tactics). */
  readonly sharedSquareAnchorEntityId?: EntityId | undefined;
  /** Temporary natural weapon attacks granted while this status effect is active (e.g. Shifting claws). */
  readonly grantedNaturalWeapons?: ReadonlyArray<ActiveStatusNaturalWeaponGrant> | undefined;
  /** One-shot free metamagic application consumed by the bearer's next qualifying spell cast. */
  readonly freeMetamagicNextSpell?: ActiveStatusFreeMetamagicGrant | undefined;
  /** Temporary immunity to specific capability/spell IDs (e.g. *Shadow's Persistence*, *Spell Immunity*). */
  readonly immuneCapabilityIds?: ReadonlyArray<string> | undefined;
  /** Generic expiry consequence converting a stored `featurePhases[featureId].storedValue` into ability damage/drain (and optional undead rise on 0). */
  readonly onExpireStoredPhaseAbilityLoss?: ActiveStatusExpireStoredPhaseAbilityLoss | undefined;
}

/** Pure JSON-serializable temporary natural weapon grant carried by an `ActiveStatusEffect`. */
export interface ActiveStatusNaturalWeaponGrant {
  readonly id: string;
  readonly name: string;
  readonly naturalType: string;
  readonly isPrimary: boolean;
  readonly count: number;
  readonly damageDice: string;
  readonly damageType: string;
  readonly critThreatMin: number;
  readonly critMultiplier: number;
  readonly reachFt?: number | undefined;
  readonly limbGroupId?: string | undefined;
}

/** Pure JSON-serializable one-shot free metamagic grant carried by an `ActiveStatusEffect`. */
export interface ActiveStatusFreeMetamagicGrant {
  readonly metamagicFeatId?: string | undefined;
  readonly metamagicFeatIds?: ReadonlyArray<string> | undefined;
  readonly anyOwnedMetamagic?: boolean | undefined;
  readonly overrideCastingTime?: 'swift' | 'immediate' | undefined;
  readonly maxSpellLevel?: number | undefined;
  readonly tradition?: 'arcane' | 'divine' | 'any' | undefined;
}

/** Pure JSON-serializable stored-phase expiry ability-loss payload carried by an `ActiveStatusEffect`. */
export interface ActiveStatusExpireStoredPhaseAbilityLoss {
  readonly featureId: string;
  readonly ability: 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';
  readonly harmKind: 'damage' | 'drain';
  readonly riseTemplateOnZeroId?: string | undefined;
  readonly suppressRiseTemplateTags?: ReadonlyArray<string> | undefined;
  readonly riseDelayDice?: string | undefined;
  readonly riseDelayUnit?: 'rounds' | 'days' | undefined;
  readonly riseFactionId?: string | undefined;
}

/** Pure JSON-serializable depleting illusory decoy pool stored on `ActiveStatusEffect`. */
export interface ActiveStatusDecoyPool {
  readonly remainingDecoys: number;
  readonly maxDecoys: number;
  readonly piercedByVisualSight: boolean;
}

/** Pure JSON-serializable per-step movement hazard damage stored on `ActiveStatusEffect`. */
export interface ActiveStatusMovementStepDamage {
  readonly dice: string;
  readonly damageType: string;
  readonly saveType?: 'fort' | 'ref' | 'will' | undefined;
  readonly saveEffect?: 'half' | 'negates' | undefined;
}

/** Canonical illusion/divination countermeasure mask modes. */
export type IllusionMaskKind = 'false_scrying' | 'aura_mask' | 'sensory_screen' | 'figment_field';

/** Pure JSON-serializable illusion/divination masking descriptor stored on `ActiveStatusEffect` or `FieldComponent`. */
export interface ActiveStatusIllusionMask {
  readonly maskKind: IllusionMaskKind;
  readonly maskedAuraSchool?: string | undefined;
  readonly willDisbeliefDc?: number | undefined;
  readonly falseSceneSummary?: string | undefined;
}

/** Pure JSON-serializable depleting ability-damage absorption pool stored on `ActiveStatusEffect`. */
export interface ActiveStatusAbilityDamageAbsorption {
  readonly remaining: number;
  readonly abilities?: ReadonlyArray<string> | undefined;
}

/**
 * Trigger-release metadata stored on an active status effect so event windows can discharge it declaratively.
 */
export interface ActiveStatusTriggerRelease {
  readonly triggerWindows: ReadonlyArray<string>;
  readonly actionCost: 'free' | 'immediate' | 'none';
  readonly consumesCharge: boolean;
  readonly releasePowerId?: string | undefined;
  readonly releaseSpellId?: string | undefined;
  readonly releaseConditionId?: string | undefined;
  readonly releaseDamageDice?: string | undefined;
  readonly releaseDamageType?: string | undefined;
  readonly releaseDurationRounds?: number | undefined;
  readonly healDice?: string | undefined;
  readonly cureConditionIds?: ReadonlyArray<string> | undefined;
  readonly exclusiveGroup?: string | undefined;
}

/** Canonical reason codes recorded when an `ActiveStatusEffect` leaves an entity. */
export type StatusEffectExpiryReason =
  | 'duration'
  | 'removed'
  | 'replaced'
  | 'broken_on_hit'
  | 'stance_lost'
  | 'secondary_resolved'
  | 'cured'
  | 'aura_exited';

/** Bounded historical record of an expired or removed status effect. */
export interface ExpiredStatusEffectRecord {
  readonly effectId: string;
  readonly expiredTurn: number;
  readonly reason: StatusEffectExpiryReason;
  readonly sourceEntityId?: EntityId | undefined;
  readonly interruptReason?: string | undefined;
}

/**
 * Component holding all active status effects on an entity.
 */
export interface StatusEffectsComponent {
  readonly type: ComponentType.StatusEffects;
  readonly activeEffects: ReadonlyArray<ActiveStatusEffect>;
  /** Bounded FIFO history of the most recently expired/removed status effects (max `20`). */
  readonly expiredHistory?: ReadonlyArray<ExpiredStatusEffectRecord> | undefined;
}

/**
 * Standard 5-tier D&D 3.5e NPC attitude categories plus legacy 'neutral'.
 */
export type AttitudeTier = 'hostile' | 'unfriendly' | 'indifferent' | 'neutral' | 'friendly' | 'helpful';

/**
 * Component defining an NPC's attitude towards another entity or faction.
 */
export interface AttitudeComponent {
  readonly type: ComponentType.Attitude;
  readonly attitude: AttitudeTier;
}

/**
 * Component storing the generated identity details of a promoted entity (such as name, title, mannerisms).
 */
export interface IdentityComponent {
  readonly type: ComponentType.Identity;
  readonly name: string;
  readonly title?: string | undefined;
  readonly role?: string | undefined;
  readonly mannerisms: ReadonlyArray<string>;
  readonly colorOverride?: string | null | undefined;
}

/**
 * Represents a transient emotional reaction or thought of an entity.
 */
export interface Thought {
  readonly turn: number;
  readonly eventSummary: string;
  readonly stressDelta: number;
  readonly relatedEntityId?: EntityId | undefined;
  readonly thoughtId?: string | undefined;
  readonly moodDelta?: number | undefined;
  readonly expiresAtTurn?: number | undefined;
  readonly stackCount?: number | undefined;
  readonly maxStacks?: number | undefined;
}

/** Mood tier classifications derived from aggregated actor mood (`0..100`). */
export type MoodTier = 'ecstatic' | 'happy' | 'content' | 'stressed' | 'breaking' | 'catatonic';

/** Positive behavioral/statistical inspiration states triggered at high mood (open vocabulary). */
export type InspirationKind = string;

/** Emergent mental break states triggered when mood collapses under sustained stress (open vocabulary). */
export type MentalBreakKind = string;

/** Active temporary inspiration timer stored on `MemoryComponent`. */
export interface ActiveInspirationState {
  readonly kind: InspirationKind;
  readonly expiresAtTurn: number;
}

/** Active temporary mental break timer stored on `MemoryComponent`. */
export interface ActiveMentalBreakState {
  readonly kind: MentalBreakKind;
  readonly expiresAtTurn: number;
}

/**
 * Represents an item of knowledge (such as secrets or rumors) stored by an entity.
 */
export interface KnowledgeItem {
  readonly id: string;
  readonly type: 'rumor' | 'location' | 'weakness' | 'secret';
  readonly description: string;
  readonly tags: ReadonlyArray<string>;
}

/**
 * Represents a rumor item template or instance within an entity's rumor pool.
 */
export interface RumorItem {
  readonly id: string;
  readonly text: string;
  readonly sourceEventId?: string | undefined;
  readonly turnCreated: number;
  readonly persistent?: boolean | undefined;
  readonly secretId?: string | undefined;
  readonly deedTags?: ReadonlyArray<string> | undefined;
}

/**
 * Component tracking an entity's memories, grudges, and faction reputations.
 */
export interface MemoryComponent {
  readonly type: ComponentType.Memory;
  readonly grudges: ReadonlyArray<string>;
  readonly factionStandings: Record<string, number>;
  readonly facts: ReadonlyArray<string>;
  readonly facets?: Readonly<Record<string, number>> | undefined;
  readonly values?: Readonly<Record<string, number>> | undefined;
  readonly stress?: number | undefined;
  readonly thoughts?: ReadonlyArray<Thought> | undefined;
  readonly knowledge: Readonly<Record<string, KnowledgeItem>>;
  readonly timesTalked?: number | undefined;
  readonly timesTraded?: number | undefined;
  readonly timesIntimidated?: number | undefined;
  readonly timesHelped?: number | undefined;
  readonly timesBetrayed?: number | undefined;
  readonly patienceThreshold?: number | undefined;
  readonly annoyedDuration?: number | undefined;
  readonly gratefulDuration?: number | undefined;
  readonly deflectionLines?: ReadonlyArray<string> | undefined;
  readonly sessionMarkupModifier?: number | undefined;
  readonly rumorPool?: ReadonlyArray<RumorItem> | undefined;
  readonly compromiseScore?: number | undefined;
  readonly mood?: number | undefined;
  readonly moodTier?: MoodTier | undefined;
  readonly activeInspiration?: ActiveInspirationState | undefined;
  readonly activeMentalBreak?: ActiveMentalBreakState | undefined;
  /** Cumulative count of friendly-fire hits received from an allied actor or controller. */
  readonly friendlyFireHitsReceived?: number | undefined;
  /** Orthogonal positive renown accrued from heroic, honorable, or lauded deeds (`M208`). */
  readonly fame?: number | undefined;
  /** Orthogonal negative notoriety accrued from criminal, cruel, or dreaded deeds (`M208`). */
  readonly infamy?: number | undefined;
  /** Per-faction orthogonal Fame breakdown (`M208`). */
  readonly factionFame?: Readonly<Record<string, number>> | undefined;
  /** Per-faction orthogonal Infamy breakdown (`M208`). */
  readonly factionInfamy?: Readonly<Record<string, number>> | undefined;
  /** Individualized witness deed approval/disapproval rules (`M208`). */
  readonly deedReactionRules?: ReadonlyArray<DeedReactionRule> | undefined;
}

/** Canonical death/afterlife fate assigned to a slain actor by `RulesetContract.resolveActorDeathDisposition?`. */
export type ActorDeathDisposition =
  'mortal_death' | 'afterlife' | 'banished_native_plane' | 'soul_destroyed' | 'phylactery_reforming';

/** Timed, stackable, linearly decaying directed opinion modifier stored on a `DirectedSocialEdge` (`§K.1`). */
export interface OpinionModifierEntry {
  readonly modifierId: string;
  readonly label: string;
  readonly value: number;
  readonly appliedTurn: number;
  readonly expiresAtTurn?: number | undefined;
  readonly decayPerDay?: number | undefined;
  readonly stackCount: number;
  readonly maxStacks: number;
  readonly sourceTags?: ReadonlyArray<string> | undefined;
}

/** Named relationship bond slot on a directed edge (`friend`, `rival`, `spouse`, `kin`, etc.). */
export interface BondSlotRecord {
  readonly bondKind: string;
  readonly strength: number;
  readonly establishedTurn: number;
  readonly roleTags?: ReadonlyArray<string> | undefined;
  /** Optional per-bond exclusivity scope override (`'none' | 'strict_dyad' | 'within_household' | 'within_clan_or_faction' | 'within_culture' | 'rank_asymmetric'`). */
  readonly exclusivityScope?: string | undefined;
}

/** Lean memorial snapshot stamped onto a `DirectedSocialEdge` when its target actor dies (`§N.3 #1`). */
export interface DeceasedSocialTargetRecord {
  readonly displayName: string;
  readonly templateId?: string | undefined;
  readonly factionId?: string | undefined;
  readonly diedAtTurn: number;
  readonly killerEntityId?: EntityId | undefined;
  readonly causeOfDeath?: string | undefined;
  readonly disposition?: ActorDeathDisposition | undefined;
  readonly afterlifeDestinationId?: string | undefined;
}

/** Provenance channel by which an observer discovered hidden social insight about a subject. */
export type SocialInsightDiscoverySource = 'skill_check' | 'dialogue' | 'rumor';

/** Persisted social insight discovered by an observer about a subject actor (`§S.1 #11`). */
export interface DiscoveredSocialInsightRecord {
  readonly subjectEntityId: EntityId;
  readonly knownImpression: boolean;
  readonly knownMotives: boolean;
  readonly discoveredThirdPartyTargetIds: ReadonlyArray<EntityId>;
  readonly discoveredAtTurn: number;
  readonly source: SocialInsightDiscoverySource;
}

/** Two-phase timestamped attitude shift record on a directed social edge (Gap 35). */
export interface TemporaryAttitudeShiftRecord {
  readonly shiftId: string;
  readonly label: string;
  readonly appliedTurn: number;
  readonly expiresAtTurn: number;
  readonly startingAttitude: AttitudeTier;
  readonly shiftedAttitude: AttitudeTier;
  readonly postExpiryAttitude?: AttitudeTier | undefined;
  readonly postExpiryExpiresAtTurn?: number | undefined;
}

/** Sparse directed social edge from the owning actor (`observer`) toward `targetEntityId`. */
export interface DirectedSocialEdge {
  readonly targetEntityId: EntityId;
  readonly axes: Readonly<Record<string, number>>;
  readonly opinionModifiers: ReadonlyArray<OpinionModifierEntry>;
  readonly bonds: ReadonlyArray<BondSlotRecord>;
  readonly lastInteractionTurn: number;
  readonly interactionCounts?: Readonly<Record<string, number>> | undefined;
  readonly targetMemorial?: DeceasedSocialTargetRecord | undefined;
  /** Remaining URR-style conversation patience `[0, 100]` (`§O.4`). Defaults to `100` when omitted. */
  readonly currentPatience?: number | undefined;
  /** World hour watermark at which `currentPatience` was last updated (for passive hourly recovery). */
  readonly lastPatienceUpdatedHour?: number | undefined;
  /** World hour until which this actor refuses further social actions due to exhausted patience (`0`). */
  readonly patienceExhaustedUntilHour?: number | undefined;
  /** Map of `socialActionId -> worldHour` until which that specific social action is on cooldown for this dyad. */
  readonly actionCooldownsUntilHour?: Readonly<Record<string, number>> | undefined;
  /** AwSW-style encounter momentum counter for gating high-stakes actions within an active conversation. */
  readonly encounterPositiveMomentum?: number | undefined;
  /** Active/decaying temporary attitude shifts evaluated read-only against `state.globalTurn` (Gap 35). */
  readonly temporaryAttitudeShifts?: ReadonlyArray<TemporaryAttitudeShiftRecord> | undefined;
}

/**
 * Sparse pairwise directed social graph (`observer -> target`) and persisted social insight ledger.
 * Strictly orthogonal to `NeedsComponent`, `MemoryComponent` (unary mood/facets/values), and `PreferencesComponent`.
 */
export interface SocialGraphComponent {
  readonly type: ComponentType.SocialGraph;
  readonly edges: Readonly<Record<string, DirectedSocialEdge>>;
  readonly discoveredInsights?: Readonly<Record<string, DiscoveredSocialInsightRecord>> | undefined;
}

/**
 * Represents a recorded event in a promoted entity's timeline/history.
 */
export interface ChronicleEvent {
  readonly turn: number;
  readonly type: string;
  readonly summary: string;
  readonly relatedEntityIds?: ReadonlyArray<EntityId> | undefined;
}

/**
 * Component tracking player interaction scores, scars, and history of a promoted entity.
 */
export interface ChronicleComponent {
  readonly type: ComponentType.Chronicle;
  readonly pis: number;
  readonly scars: ReadonlyArray<string>;
  readonly coreMemories: ReadonlyArray<string>;
  readonly eventExcerpts: ReadonlyArray<string>;
}

/**
 * Component tracking hierarchy rank, cheat death count, and nemesis status.
 */
export interface NemesisComponent {
  readonly type: ComponentType.Nemesis;
  readonly hierarchyId: string;
  readonly rankId: string;
  readonly tier: number;
  readonly cheatedDeathCount: number;
  readonly lastDeathTurn: number;
  readonly returnDelay?: number | undefined;
  readonly targetAreaId?: string | undefined;
  readonly lastEncounterTurn?: number | undefined;
}

/**
 * Component tracking player interaction scores that decay over time.
 */
export interface InteractionScoreComponent {
  readonly type: ComponentType.InteractionScore;
  readonly score: number;
}

/**
 * Tactical stance package governing a controlled companion or minion's AI behavior.
 * - `'aggressive'`: Proactively hunts any hostile within aggroRadius (up to leashRadius from controller).
 * - `'defensive'`: Only engages hostiles within defendRadius of the controller or close to self; otherwise follows.
 * - `'passive'`: Never initiates attacks; only follows the controller.
 * - `'hold'`: Holds current tile without moving; only attacks adjacent hostiles in melee (or ranged if capable).
 */
export type CompanionStance = 'aggressive' | 'defensive' | 'passive' | 'hold';

/** Canonical controlled-actor relationship role (`'companion' | 'livestock' | 'resident' | 'retainer' | 'mount' | 'guard' | 'laborer' | 'pet'`). */
export type ControllerLinkRole =
  'companion' | 'livestock' | 'resident' | 'retainer' | 'mount' | 'guard' | 'laborer' | 'pet';

/**
 * Component linking an entity to its controller/master (minions, companions, familiars, eidolons, summons, party members, livestock).
 */
export interface ControllerLinkComponent {
  readonly type: ComponentType.ControllerLink;
  readonly controllerEntityId: EntityId;
  /** Open relationship tags (e.g. ['animal_companion', 'mount', 'familiar'], ['party_member', 'hireling'], ['summon', 'temporary_ally']). */
  readonly tags: ReadonlyArray<string>;
  readonly role?: ControllerLinkRole | undefined;
  readonly assignedZoneId?: string | undefined;
  readonly shareInitiative?: boolean | undefined;
  readonly expirationTurn?: number | undefined;
  readonly stance?: CompanionStance | undefined;
  readonly commandTargetId?: EntityId | undefined;
  readonly followDistance?: number | undefined;
  readonly leashRadius?: number | undefined;
  /** Handle Animal / beast-training trick IDs learned by this creature (`attack`, `defend`, `down`, `heel`, `stay`, etc.). */
  readonly trainedTricks?: ReadonlyArray<string> | undefined;
  /** Active Handle Animal General Purpose package ID (`combat_riding`, `fighting`, `guarding`, `heavy_labor`, `hunting`, `performance`, `riding`). */
  readonly generalPurpose?: string | undefined;
  /** Ordered Custom-GX / FFXII-style `When -> Then` Gambit rules evaluated when `battle` authority is `tactical_directive` or `direct_control`. */
  readonly gambits?: ReadonlyArray<CompanionGambitRule> | undefined;
  /** World turn until which a successful Handle Animal `Push` (`DC 25`) unlocks untrained tricks or unnatural-target orders. */
  readonly pushedUntilTurn?: number | undefined;
  /** True when the controller is currently mounted on this steed. */
  readonly isMountedByController?: boolean | undefined;
  /** Saddle category fitted on this mount (`none` = bareback `-5` Ride penalty, `military` = `+2` Stay in Saddle). */
  readonly mountSaddleKind?: MountSaddleKind | undefined;
  /** Consecutive rounds `Spur Mount` (`Ride DC 15`) has been used (`1, 2, 3...` doubling damage `1, 2, 4, 8...`). */
  readonly consecutiveSpurRounds?: number | undefined;
  /** Turn watermark of the most recent `Spur Mount` check. */
  readonly lastSpurTurn?: number | undefined;
  /** Active mounted cover mode (`none` | `cover` | `attack_from_cover`). */
  readonly activeMountCoverMode?: MountCoverMode | undefined;
  /** Explicit per-entity area-transition follow override (`false` keeps livestock/residents in their assigned area). */
  readonly followsAcrossAreas?: boolean | undefined;
  /** Domestication / handler trust gauge (`0..100`) raised by feeding, soothing, Wild Empathy, and rearing (`M212`). */
  readonly bondStrength?: number | undefined;
  /** True once a wild or juvenile beast has been fully domesticated (`M212`). */
  readonly domesticated?: boolean | undefined;
  /** Care need IDs (`satiation`, `shelter`, etc.) monitored during juvenile domestication and husbandry (`M212`). */
  readonly careNeedIds?: ReadonlyArray<string> | undefined;
  /** Entity ID of the mount this actor is currently riding, if mounted (`M220`). */
  readonly mountedOnId?: EntityId | undefined;
  /** Entity ID of the rider currently mounted on this actor, if acting as a mount (`M220`). */
  readonly riderId?: EntityId | undefined;
  /** Distance in feet the mount has moved during the current round (`M220`). */
  readonly mountMovedDistanceFtThisRound?: number | undefined;
  /** Whether the rider has already used the Mounted Combat feat reactive hit-negation this round (`M220`). */
  readonly mountedCombatNegationUsedThisRound?: boolean | undefined;
  /** Temporary spell-granted tricks that do not consume permanent maxTricks capacity (`M220`). */
  readonly temporaryTricks?:
    | ReadonlyArray<{
        readonly trickId: string;
        readonly expiresAtTurn?: number | undefined;
        readonly sourceId?: string | undefined;
      }>
    | undefined;
  /** Control pool key for summon/undead control budget accounting (e.g. `'undead_control'`, `B3.13`). */
  readonly controlPoolKey?: string | undefined;
  /** HD unit cost consumed from `controlPoolKey` while controlled (`B3.13`). */
  readonly controlCostHd?: number | undefined;
  /** Unique cast ID linking concentration/aura lifetime to controlled entities (`B3.3`, `B3.13`). */
  readonly sourceCastId?: string | undefined;
  /** Maximum command range in feet from controller to controlled creature (`B3.13`). */
  readonly commandRangeFt?: number | undefined;
  /** Behavior when controller loses concentration or control budget (`B3.3`, `B3.13`). */
  readonly onControlLost?: SummonControlLossPolicy | undefined;
}

/** Policy governing what happens to a controlled summon/minion when control breaks or expires (`M221A`). */
export type SummonControlLossPolicy = 'dismiss' | 'release_uncontrolled' | 'turn_hostile';

/**
 * Canonical recharge cycle for modular resource pools.
 * `'daily'` refreshes strictly when the calendar day advances (`currentDay > lastRefreshedDay`),
 * `'weekly'` refreshes once 7 calendar days have elapsed since `lastRefreshedDay`,
 * distinct from `'rest_8h'` which refreshes on every completed 8-hour rest.
 */
export type ResourceRefreshCycle =
  'round' | 'encounter' | 'short_rest' | 'rest_8h' | 'daily' | 'weekly' | 'on_level_up';

/**
 * Pool entry for modular character resources (rage uses, turn undead, smite, ki).
 */
export interface ResourcePoolEntry {
  readonly current: number;
  readonly max: number;
  readonly resetOnRest: boolean;
  readonly label?: string | undefined;
  readonly refreshCycle?: ResourceRefreshCycle | undefined;
  /** Calendar day watermark of the last `'daily'` refresh (prevents double-refreshing on same-day rests). */
  readonly lastRefreshedDay?: number | undefined;
  readonly actionCost?: 'standard' | 'move' | 'full_round' | 'swift' | 'immediate' | 'free' | 'none' | undefined;
  readonly icon?: string | undefined;
  readonly poolTags?: ReadonlyArray<string> | undefined;
  readonly unlimitedUses?: boolean | undefined;
  readonly fuelPoolTag?: string | undefined;
  readonly fuelPoolCost?: number | undefined;
  /** When true, `refreshResourcePools` skips auto-filling this pool (e.g., XPH `psionic_focus`). */
  readonly manualRechargeOnly?: boolean | undefined;
}

/** Projected natural healing rate and bleed-negation summary on `ResourcePoolComponent` (`M219`). */
export interface ActorHealingRateProjection {
  readonly ratePerRound: number;
  readonly multiplier: number;
  readonly negatesBleed: boolean;
  readonly sourcePaths?: ReadonlyArray<string> | undefined;
}

/**
 * Component tracking named modular resource pools.
 */
export interface ResourcePoolComponent {
  readonly type: ComponentType.ResourcePool;
  readonly pools: Readonly<Record<string, ResourcePoolEntry>>;
  readonly healingRate?: ActorHealingRateProjection | undefined;
}

/**
 * Combat weapon grip modes for armed actors.
 */
export type WeaponGripMode = 'one_handed' | 'two_handed' | 'double_weapon_twf';

/** Trigger condition for an armed off-turn Immediate Action reaction ability. */
export type ImmediateReactionTrigger =
  | 'off'
  | 'before_melee_attack'
  | 'after_melee_hit'
  | 'before_any_attack'
  | 'after_any_attack'
  | 'on_enemy_charge_attack'
  | 'before_incoming_aoo'
  | 'on_enemy_adjacent_move'
  | 'on_enemy_provokes_aoo'
  | 'on_enemy_spell_cast'
  | 'on_will_save'
  | 'on_fort_save'
  | 'on_ref_save'
  | 'on_any_save'
  | 'on_incoming_psionic_or_spell'
  | 'on_lethal_hp_threshold'
  | 'on_skill_check';

/** Execution mode governing how an armed reaction policy fires when its trigger window opens. */
export type ImmediateReactionPolicyMode = 'auto_trigger' | 'auto_pause_prompt' | 'pre_arm_next_roll';

/** Configuration for an armed Immediate Action reaction ability (e.g. 'abrupt_jaunt', 'invisible_fist'). */
export interface ImmediateReactionPolicy {
  readonly enabled: boolean;
  readonly trigger: ImmediateReactionTrigger;
  readonly mode?: ImmediateReactionPolicyMode | undefined;
  readonly preArmed?: boolean | undefined;
}

/**
 * Serializable per-actor symmetric Stealth state governed by the 6-second round cadence.
 */
export interface StealthStanceState {
  readonly isStealthed: boolean;
  readonly fastStealth: boolean;
  readonly lastHideRoll?: number | undefined;
  readonly lastMoveSilentlyRoll?: number | undefined;
  readonly nextStealthCheckRound: number;
  readonly reStealthCooldownRound: number;
}

/** Serializable periodic aura payload attached to an active stance subsumption overlay (Tier 1 Console). */
export interface StanceSubsumptionAuraState {
  readonly damageDice: string;
  readonly radiusFt: number;
  readonly saveDc: number;
  readonly saveType: 'fort' | 'ref' | 'will';
  readonly halfFireHalfUntyped?: boolean | undefined;
}

/** Serializable state for a temporarily subsumed stance group overlay (Tier 1 Console). */
export interface StanceSubsumptionState {
  readonly overrideId: string;
  readonly subsumedStanceId: string;
  readonly keepSubsumedActive?: boolean | undefined;
  readonly startedTurn: number;
  readonly statusId?: string | undefined;
  readonly maxMoveFtPerTurn?: number | undefined;
  readonly cannotReactivateUntilTurn?: number | undefined;
  readonly burningAura?: StanceSubsumptionAuraState | undefined;
}

/** Serializable state for a generic multi-phase or charged ability tracker (Tier 1 Console). */
export interface FeaturePhaseState {
  readonly phase: string;
  readonly armedTurn: number;
  readonly expiresTurn?: number | undefined;
  readonly storedValue?: number | undefined;
  readonly cooldownUntilTurn?: number | undefined;
  /** Optional ordered phases cycled automatically each turn start (e.g. `['light', 'darkness']`). */
  readonly cyclePhases?: ReadonlyArray<string> | undefined;
  /** Optional generic reactive ward trigger kind evaluated on incoming damage/mitigation. */
  readonly reactiveTriggerKind?: 'on_energy_resist' | 'on_hit_taken' | undefined;
  /** Optional energy type filter for `reactiveTriggerKind === 'on_energy_resist'`. */
  readonly reactiveTriggerDamageType?: string | undefined;
  /** Optional ward status ID removed when a reactive ward discharges into `'charged'`. */
  readonly reactiveWardStatusId?: string | undefined;
  /** Optional cooldown rounds applied when a reactive ward discharges. */
  readonly cooldownRoundsOnDischarge?: number | undefined;
}

/**
 * Component storing active tactical stances and combat trade-offs (Power Attack, Combat Expertise, Fighting Defensively)
 * as well as data-driven doctrine settings, weapon grip mode, armed off-turn reaction policies, and stealth stance state.
 */
export interface TacticalDoctrineComponent {
  readonly type: ComponentType.TacticalDoctrine;
  readonly powerAttackAmount?: number | undefined;
  readonly combatExpertiseAmount?: number | undefined;
  readonly fightingDefensively?: boolean | undefined;
  readonly totalDefense?: boolean | undefined;
  readonly decisiveStrike?: boolean | undefined;
  readonly whirlingFrenzy?: boolean | undefined;
  readonly gripMode?: WeaponGripMode | undefined;
  readonly settings?: Readonly<Record<string, boolean | number | string>> | undefined;
  /** Active stance IDs keyed by stance group ID (e.g. `{ martial_stance: ['punishing_stance', 'pearl_of_black_doubt'] }`). */
  readonly activeStanceGroups?: Readonly<Record<string, ReadonlyArray<string>>> | undefined;
  /** Per-round usage counter for triggered or retaliatory abilities (reset at round start). */
  readonly triggeredUsesThisRound?: Readonly<Record<string, number>> | undefined;
  /** Armed off-turn Immediate Action reaction policies keyed by pool/ability ID. */
  readonly reactionPolicies?: Readonly<Record<string, ImmediateReactionPolicy>> | undefined;
  /** Symmetric manual Stealth stance and 6-second check cadence state. */
  readonly stealth?: StealthStanceState | undefined;
  /** Temporarily subsumed stance overlays keyed by stance group ID (Tier 1 Console). */
  readonly stanceSubsumptions?: Readonly<Record<string, StanceSubsumptionState>> | undefined;
  /** Generic multi-phase or charged ability states keyed by feature ID (Tier 1 Console). */
  readonly featurePhases?: Readonly<Record<string, FeaturePhaseState>> | undefined;
}

/** Canonical universal need identifier shared across Adventure NPCs and Fortress colonists. */
export type CanonicalNeedId = 'rest' | 'nourishment' | 'shelter' | 'comfort' | 'social' | 'safety';

/** Serializable current/max/decay state for one actor need meter. */
export interface NeedMeterState {
  readonly current: number;
  readonly max: number;
  readonly decayPerInterval: number;
}

/** Universal actor physiological and psychological need meters component. */
export interface NeedsComponent {
  readonly type: ComponentType.Needs;
  readonly needs: Readonly<Record<string, NeedMeterState>>;
  /** Monotonic global-turn watermark up to which this actor's needs have already been simulated. */
  readonly lastSyncTurn?: number | undefined;
}

/** Multi-step active colony labor task state tracked on `LaborProfileComponent`. */
export interface ActiveLaborJobState {
  readonly jobId: string;
  readonly kind: LaborKind;
  readonly phase: 'fetch_item' | 'move_to_target' | 'execute' | 'deliver_item';
  readonly targetCoord: VoxelCoord;
  readonly targetEntityId?: EntityId | undefined;
  readonly carriedItemEntityId?: EntityId | undefined;
  readonly destinationCoord?: VoxelCoord | undefined;
  readonly workshopEntityId?: EntityId | undefined;
  readonly billId?: string | undefined;
  readonly blueprintId?: string | undefined;
  readonly reservedResourceKeys: ReadonlyArray<string>;
}

/** Priority-driven autonomous labor assignment profile component. */
export interface LaborProfileComponent {
  readonly type: ComponentType.LaborProfile;
  readonly priorities: Readonly<Record<string, number>>;
  readonly occupationId?: string | undefined;
  readonly primaryJobTypeId?: string | undefined;
  readonly hobbyId?: string | undefined;
  readonly activeJob?: ActiveLaborJobState | undefined;
}

/** Intrinsic deterministic actor tastes, aversions, taboos, and romance/social attraction vectors. */
export interface PreferencesComponent {
  readonly type: ComponentType.Preferences;
  readonly tagAffinities: Readonly<Record<string, number>>;
  readonly tabooTags: ReadonlyArray<string>;
  readonly attractionTags?: ReadonlyArray<string> | undefined;
  readonly excludedAttractionTags?: ReadonlyArray<string> | undefined;
}

/** Canonical ordered tuple of ruleset-agnostic Tier 1 Tactical Deck refresh policies. */
export const TACTICAL_DECK_REFRESH_POLICIES = [
  'random_draw_auto_refresh',
  'action_recovery',
  'encounter_once'
] as const;

/** Canonical refresh policy governing a ruleset-agnostic Tier 1 Tactical Deck. */
export type TacticalDeckRefreshPolicy = (typeof TACTICAL_DECK_REFRESH_POLICIES)[number];

/** Serializable state for one named Tactical Deck (`known` / `readied` / `granted` / `withheld` / `expended`). */
export interface TacticalDeckState {
  readonly deckId: string;
  readonly refreshPolicy: TacticalDeckRefreshPolicy;
  readonly ownerSourceId?: string | undefined;
  /** Optional Tier 2 recovery rule key (e.g. `'full_recovery_swift_attack'`, `'single_recovery_full_round'`). */
  readonly recoveryRuleKey?: string | undefined;
  readonly knownIds: ReadonlyArray<string>;
  readonly readiedIds: ReadonlyArray<string>;
  readonly grantedIds: ReadonlyArray<string>;
  readonly withheldIds: ReadonlyArray<string>;
  readonly expendedIds: ReadonlyArray<string>;
  readonly initialGrantedCount: number;
  readonly initializedForEncounter: boolean;
}

/** Component tracking ruleset-agnostic tactical card/maneuver decks on an actor. */
export interface TacticalDeckComponent {
  readonly type: ComponentType.TacticalDeck;
  readonly decks: Readonly<Record<string, TacticalDeckState>>;
}

/** Priority order when healing is applied to an actor carrying a Delayed Damage Buffer. */
export type DelayedDamageHealPriority = 'hp_first' | 'buffer_first';

/**
 * Component buffering incoming HP damage up to `maxCapacity` and draining at the end of the actor's next turn.
 * Off-turn damage enters `pendingDrainAmount` (drains at end of upcoming turn); damage taken during the actor's
 * own turn enters `deferredNextTurnAmount` and promotes at turn end to drain at the end of the following turn.
 */
export interface DelayedDamageBufferComponent {
  readonly type: ComponentType.DelayedDamageBuffer;
  readonly maxCapacity: number;
  readonly pendingDrainAmount: number;
  readonly deferredNextTurnAmount: number;
  readonly bufferedAmount: number;
  readonly isActorsOwnTurn: boolean;
  readonly healPriority?: DelayedDamageHealPriority | undefined;
  readonly sourcePath?: string | undefined;
}

/**
 * Serializable state for a ruleset-agnostic mutable integer point allocation pool (e.g., Essentia).
 */
export interface PointAllocationPoolState {
  readonly poolId: string;
  readonly totalPoints: number;
  readonly allocations: Readonly<Record<string, number>>;
  readonly capacityByReceptacle: Readonly<Record<string, number>>;
  readonly defaultCapacity: number;
  readonly reallocatedThisRound?: boolean | undefined;
  /** Receptacles whose allocated points cannot be decreased until the next 8h rest (Gap 11). */
  readonly lockedReceptacleIds?: ReadonlyArray<string> | undefined;
  /** Temporary overcharges/overrides keyed by receptacle ID (`expiresTurn` exclusive, Gap 11). */
  readonly effectivePointOverrides?:
    Readonly<Record<string, { readonly points: number; readonly expiresTurn: number }>> | undefined;
}

/**
 * Component tracking ruleset-agnostic mutable integer point pools assigned across active receptacles.
 */
export interface PointAllocationComponent {
  readonly type: ComponentType.PointAllocation;
  readonly pools: Readonly<Record<string, PointAllocationPoolState>>;
}

/**
 * Canonical ordered tuple of every supported `InvariantConditionRule` evaluated by the engine
 * and enforced by system-content validators.
 */
export const INVARIANT_CONDITION_RULE_VALUES = [
  'no_magic_or_masterwork_gear',
  'no_armor_or_shield',
  'no_metal_armor_or_shield',
  'no_weapon_use',
  'alignment_must_match_allowed',
  'deity_alignment_within_one_step',
  'deity_not_anathema',
  'no_evil_association',
  'no_dishonorable_or_evil_acts',
  'no_nature_desecration',
  'no_lethal_harm_on_humanoids_or_helpless',
  'no_lethal_harm_on_living',
  'no_abandoning_allies',
  'patron_deity_unchanged'
] as const;

/** Immutable Set of valid `InvariantConditionRule` strings for O(1) validator checks. */
export const VALID_INVARIANT_CONDITION_RULES: ReadonlySet<string> = new Set<string>(INVARIANT_CONDITION_RULE_VALUES);

/**
 * Ruleset-agnostic invariant condition rule watched continuously on an actor
 * (e.g., *Vow of Poverty* gear vows, alignment locks, nonviolence / peace oaths).
 */
export type InvariantConditionRule = (typeof INVARIANT_CONDITION_RULE_VALUES)[number];

/**
 * Single JSON-serializable Invariant Track entry monitoring a progressive feature/vow/template.
 */
export interface InvariantTrackEntry {
  readonly trackId: string;
  readonly label: string;
  readonly sourcePathPrefix: string;
  readonly watchedRules: ReadonlyArray<InvariantConditionRule>;
  readonly watchedDeedTags?: ReadonlyArray<string> | undefined;
  readonly status: 'active' | 'violated';
  readonly violationScope?: 'temporary' | 'full' | undefined;
  readonly acquiredAtCharacterLevel: number;
  readonly atoneable: boolean;
  readonly allowedAlignments?: ReadonlyArray<string> | undefined;
  readonly onBreakApplyStatusId?: string | undefined;
  readonly breakDurationTurns?: number | undefined;
  readonly violatedAtTurn?: number | undefined;
  readonly violationReason?: string | undefined;
  /** Turn until which a timed violation (e.g., Druid 24-hour metal armor penalty after removal) remains locked (`M209`). */
  readonly lockedUntilTurn?: number | undefined;
  /** Whether restoring this violated track requires a formal clergy Atonement rite (`M209`). */
  readonly requiresAtonement?: boolean | undefined;
  /** Cooldown duration in hours after a gear violation is removed before the track automatically clears (`M209`). */
  readonly gearViolationCooldownHours?: number | undefined;
  /** Deed tags that immediately violate this track when committed (`M209`). */
  readonly forbiddenDeedTags?: ReadonlyArray<string> | undefined;
  /** Effect tags that immediately violate this track when used (`M209`). */
  readonly forbiddenEffectTags?: ReadonlyArray<string> | undefined;
  /** Class ID whose spellcasting is suppressed while this track is violated (`M209`). */
  readonly suppressCastingClassId?: string | undefined;
  /** Class ID whose class features are suppressed while this track is violated (`M209`). */
  readonly suppressFeatureClassId?: string | undefined;
  /** Ability categories (`'ex' | 'su' | 'sp'`) of `suppressFeatureClassId` suppressed while violated (`M209`). */
  readonly suppressFeatureCategories?: ReadonlyArray<'ex' | 'su' | 'sp'> | undefined;
  /** Whether Cleric granted domain powers and domain spell access are suppressed while violated (`M209`). */
  readonly suppressDomains?: boolean | undefined;
  /** Class ID blocked from gaining additional levels while this invariant track is `'violated'`. */
  readonly blocksClassProgressionId?: string | undefined;
  /** Patron deity ID recorded at acquisition for `patron_deity_unchanged` enforcement. */
  readonly boundPatronId?: string | undefined;
  /** Companion link tags forfeited when this track suffers a `'full'` violation (e.g. `['animal_companion']`, `['special_mount']`). */
  readonly forfeitCompanionTags?: ReadonlyArray<string> | undefined;
}

/**
 * Component storing all active and violated invariant tracks protecting an actor's progressive tracks.
 */
export interface InvariantTrackComponent {
  readonly type: ComponentType.InvariantTrack;
  readonly tracks: ReadonlyArray<InvariantTrackEntry>;
}

/** Bound spatial coordinate anchor in a specific area for a semantic `place:*` tag. */
export interface BoundPlaceAnchor {
  readonly areaId: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly entityId?: EntityId | undefined;
}

/** Declarative daily/seasonal/weekday/festival schedule time block descriptor. */
export interface ScheduleBlockSpec {
  readonly startHour: number;
  readonly endHour: number;
  readonly everyHours?: number | undefined;
  readonly dayPhases?: ReadonlyArray<string> | undefined;
  readonly seasons?: ReadonlyArray<'spring' | 'summer' | 'autumn' | 'winter'> | undefined;
  readonly weekdays?: ReadonlyArray<WeekdayKind> | undefined;
  readonly festivalOnly?: boolean | undefined;
  readonly festivalIds?: ReadonlyArray<string> | undefined;
  readonly activityId: string;
  readonly placeTag?: string | undefined;
  readonly jobTypeId?: string | undefined;
  readonly applyVerb?: string | undefined;
  readonly priority?: number | undefined;
  /** Explicit authored tie-break weight used when multiple matching schedule blocks share equal specificity. */
  readonly weight?: number | undefined;
  readonly label?: string | undefined;
}

/**
 * Component binding an actor to a campaign `ScheduleTemplate` and optional template-level overrides
 * plus resolved `place:*` anchor coordinates.
 */
export interface ScheduleComponent {
  readonly type: ComponentType.Schedule;
  readonly templateId?: string | undefined;
  readonly customBlocks?: ReadonlyArray<ScheduleBlockSpec> | undefined;
  readonly boundPlaces: Readonly<Record<string, BoundPlaceAnchor>>;
  readonly currentActivityId?: string | undefined;
  readonly currentBlockLabel?: string | undefined;
  readonly lastScheduleSyncTurn?: number | undefined;
  readonly patrolWaypointIndex?: number | undefined;
}

/**
 * Opt-in component hydrated on livestock Actors (`Rule #18`) tracking feeding state,
 * per-product yield readiness watermarks, strain quality, and pasture assignment.
 */
export interface HusbandryComponent {
  readonly type: ComponentType.Husbandry;
  readonly speciesTag: string;
  readonly pastureId?: string | undefined;
  readonly lastFedTurn: number;
  readonly isFed: boolean;
  readonly quality: number;
  /** Monotonic turn watermark when each yield verb (`milk`, `shear`, `collect_egg`) was last harvested/caught up. */
  readonly lastYieldTurnByVerb: Readonly<Record<string, number>>;
  /** Ready flag per yield verb indicating an active physical harvest is currently available on the actor. */
  readonly readyYieldByVerb: Readonly<Record<string, boolean>>;
  readonly lastUpdatedTurn: number;
  /** Optional dynamically blended husbandry profile (yields/feed tags) attached on cross-species hybrids (`Task 222.6`). */
  readonly customProfile?: HusbandryProfile | undefined;
}

/**
 * Tier 1 Console biological lifecycle component tracking birth turn, species stage table,
 * configurable gender ID, non-destructive life stage, *Timeless Body* penalty lock, live gestation,
 * or incubating egg payload (`M212`).
 */
export interface LifeCycleComponent {
  readonly type: ComponentType.LifeCycle;
  readonly birthTurn: number;
  readonly stageTableId: string;
  readonly currentStageId: string;
  /** Optional configured gender ID from `campaign.genders` (projected as `gender:<id>` semantic tag). */
  readonly genderId?: string | undefined;
  readonly lifespanDays?: number | undefined;
  /** Stage ID at which physical aging penalties were frozen by a `freeze_aging_penalties` rule override (SRD *Timeless Body*). */
  readonly agingPenaltiesLockedAtStageId?: string | undefined;
  readonly gestation?: GestationRecord | undefined;
  readonly eggIncubation?: EggIncubationRecord | undefined;
  readonly lastSyncedTurn?: number | undefined;
}

/**
 * Tier 1 Console component tracking an actor's discovered, active, completed, and failed
 * personal ambitions (`ambitions.json`, `M213`, Universal Actor Symmetry).
 */
export interface AmbitionComponent {
  readonly type: ComponentType.Ambition;
  readonly primaryAmbitionId?: string | undefined;
  readonly discoveredAmbitionIds: ReadonlyArray<string>;
  readonly activeAmbitionIds: ReadonlyArray<string>;
  readonly completedAmbitionIds: ReadonlyArray<string>;
  readonly failedAmbitionIds: ReadonlyArray<string>;
}

/**
 * Tier 1 Console provenance component linking a promoted ECS resident back to its
 * Ring-2 `UrbanPopulationCohort` bucket (`M215`) so eviction or departure can safely demote it.
 */
export interface CohortOriginComponent {
  readonly type: ComponentType.CohortOrigin;
  readonly siteId: string;
  readonly cohortId: string;
  readonly memberIndex: number;
  readonly significanceScore: number;
}

/**
 * Single open wound entry on an actor tracked by `WoundComponent` (`M219`).
 */
export interface WoundEntry {
  readonly woundId: string;
  readonly bleedSeverity: number;
  readonly remainingRounds: number;
  readonly sourcePath?: string | undefined;
  readonly sourceEntityId?: EntityId | undefined;
}

/**
 * Tier 1 Console component tracking open bleeding wounds and cumulative bleed turn cadence (`M219`).
 */
export interface WoundComponent {
  readonly type: ComponentType.Wound;
  readonly wounds: ReadonlyArray<WoundEntry>;
  readonly bleedTurnAccumulator: number;
  readonly lastProcessedTurn?: number | undefined;
}
