import { z } from 'zod';
import type { FriendlyFirePolicy } from '../constants/friendly_fire.constants.ts';
import type { Verb } from '../constants/verbs.constants.ts';
import type {
  CampaignData,
  CurrencyConfig,
  EntityTemplate,
  FieldDefinition,
  ItemDefinition,
  StatusEffectDefinition,
  WorldClockConfig
} from './campaign.types.ts';
import type { EditorReferenceKind } from './editor_metadata.types.ts';
import type { HusbandryProfile } from './campaign/settlement.ts';
import type { DemographicProfileDefinition, SettlementCategoryDefinition } from './campaign/settlement_demographics.ts';
import type { DeityDefinition, SocialActionDefinition } from './campaign/social.ts';
import type { SettlementRoleDefinition } from './campaign/vocabularies.ts';
import type { TileDefinition } from './campaign/world.ts';
import type { CommandAuthorityProfile, CommandGranularityTier } from './command_authority.types.ts';
import type {
  ActiveStatusEffect,
  ActorDeathDisposition,
  AttitudeTier,
  FieldComponent,
  ItemComponent,
  ItemLegacyComponent,
  ItemOverlayEntry,
  ItemOverlayStoredSpellPayload,
  MovementModes,
  StatusEffectPolarity,
  TrapComponent
} from './components.types.ts';
import type {
  CardinalFacing,
  CorpseHarvestYieldOverride,
  PrimitiveMetadataRecord
} from './components/world_components.types.ts';
import type { CraftingRecipe } from './campaign/meta.ts';
import type { CraftingBill } from './colony.types.ts';
import type { GameEvent, InformationQueryFinding, InformationQueryKind } from './events.types.ts';
import type { EntityId, GameState, SubTargetCandidateDTO, TargetingContext } from './game-state.types.ts';
import type { MeleeAttackIntent, UseAbilityIntent } from './intents/combat.intents.ts';
import type { ApplyIntent, ApplyIntentTarget } from './intents/interaction.intents.ts';
import type { Intent } from './intents/intent.union.ts';
import type { InteractionChain, InteractionFrame } from './interaction_provenance.types.ts';
import type {
  GestationOutcomeSnapshot,
  LifeStageTable,
  RuntimeSpeciesCompatibilityRuleEntry,
  SpeciesCompatibilityRule
} from './lifecycle.types.ts';

/**
 * Describes a campaign verification warning or error containing pathway keys and details.
 */
export interface ValidationError {
  readonly path: string;
  readonly message: string;
  readonly severity: 'error' | 'warning';
  readonly fixSuggestion?: string;
}

/**
 * Detailed report containing lists of errors and warnings.
 */
export interface ValidationReport {
  readonly errors: ReadonlyArray<ValidationError>;
  readonly warnings: ReadonlyArray<ValidationError>;
}

/**
 * Campaign Editor panel rendering mode.
 */
export type ViewPanelType = 'singleton' | 'dictionary' | 'custom';

/**
 * Tab descriptor inside a Campaign Editor ViewGroup.
 */
export interface TabDefinition {
  id:
    | keyof CampaignData
    | 'simulation'
    | 'triggerComposer'
    | 'workbench_npc'
    | 'workbench_settlement'
    | 'workbench_deity_law';
  label: string;
  panelType: ViewPanelType;
}

/**
 * Activity-bar group descriptor for the Campaign Editor.
 */
export interface ViewGroup {
  id: string;
  icon: string;
  label: string;
  description?: string;
  tabs: TabDefinition[];
}

/**
 * Canonical Zod schema for supported RPG ruleset cartridge identifiers.
 */
export const RulesetIdSchema = z.enum(['classic', 'dnd35e']);

/**
 * Union type of supported RPG ruleset cartridge identifiers.
 */
export type RulesetId = z.infer<typeof RulesetIdSchema>;

/**
 * The effective combat and movement stats for an entity returned by the active ruleset.
 */
export interface EffectiveStats {
  readonly attack: number;
  readonly defense: number;
  readonly maxHp: number;
  readonly speed: number;
}

/**
 * Ruleset-agnostic spatial footprint, reach, and traversal capabilities for an actor.
 */
export interface ActorSpatialProfile {
  readonly baseWidth: number;
  readonly baseHeight: number;
  readonly sizeRankIndex: number;
  readonly naturalReachTiles: number;
  readonly canShareTile: boolean;
  readonly subTileScale: number;
  readonly isHelpless: boolean;
  readonly isIncorporeal: boolean;
  readonly isFlying: boolean;
  readonly isCompletelyFillingSpace: boolean;
}

/** 3-tier passability classification for a map tile under an entity's active movement modes. */
export type TilePassabilityTier = 'unimpeded' | 'difficult' | 'hazardous' | 'solid_obstacle';

/** Canonical displacement modes processed by the Tier 1 spatial displacement kernel. */
export type DisplacementMode = 'voluntary_walk' | 'charge_step' | 'forced_push' | 'forced_pull' | 'teleport' | 'swap';

/** Declarative evaluation of a tile's traversal tier and cost under active movement modes. */
export interface TileTraversalEvaluation {
  readonly passability: TilePassabilityTier;
  readonly moveCostMultiplier: number;
  readonly triggersSolidCollision: boolean;
  readonly blocksCharge: boolean;
  readonly hazardKind?: string | undefined;
}

/** Policy and provenance metadata attached to a spatial displacement step. */
export interface DisplacementContext {
  readonly mode: DisplacementMode;
  readonly isForced: boolean;
  readonly provokesAoO: boolean;
  readonly sourceEntityId?: EntityId | undefined;
  readonly ignoresDifficultTerrainForCharge?: boolean | undefined;
  readonly interaction?: InteractionChain | undefined;
}

/** Result of executing an atomic spatial displacement step or multi-step vector displacement. */
export interface DisplacementResult {
  readonly state: GameState;
  readonly moved: boolean;
  readonly anchorMoved?: boolean | undefined;
  readonly stepsMoved: number;
  readonly finalPos: { readonly x: number; readonly y: number; readonly z?: number | undefined };
  readonly stopReason:
    'completed' | 'solid_obstacle' | 'entity_blocker' | 'hazard_halted' | 'difficult_terrain_blocked' | 'out_of_bounds';
  readonly collidedTileId?: string | undefined;
  readonly collidedEntityId?: EntityId | undefined;
  readonly events: ReadonlyArray<GameEvent>;
}

/**
 * Presentational DTO for a single HUD stat socket pill (e.g., ATK/DEF in classic or BAB/AC in dnd35e).
 */
export interface HudStatSocketDTO {
  readonly label: string;
  readonly value: string;
}

/**
 * Presentational DTO projected by the active ruleset for the left-hand HUD Vitals Plate.
 */
export interface HudVitalsDTO {
  readonly levelLabel: string;
  readonly hpCurrent: number;
  readonly hpMax: number;
  readonly hpPercent: number;
  readonly xpPercent: number;
  readonly xpText: string;
  readonly primaryStat: HudStatSocketDTO;
  readonly secondaryStat: HudStatSocketDTO;
}

/**
 * Descriptive metadata for a registered Ruleset Cartridge displayed in Ruleset Selection and Editor UIs.
 */
export interface RulesetMetadata {
  readonly id: RulesetId;
  readonly name: string;
  readonly shortLabel: string;
  readonly badgeIcon: string;
  readonly version: string;
  readonly description: string;
  readonly features: ReadonlyArray<string>;
}

/**
 * Supported campaign registry keys populated by root-level ruleset cartridge base content files.
 */
export type RulesetBaseContentKey = 'items' | 'entities' | 'status' | 'effects';

/**
 * Descriptor declaring a root-level base JSON file loaded from `public/data/rulesets/<rulesetId>/`.
 */
export interface RulesetBaseFileDescriptor {
  readonly key: RulesetBaseContentKey;
  readonly filename: string;
}

/**
 * Descriptor declaring a System Content JSON file loaded from `public/data/rulesets/<rulesetId>/`.
 */
export interface RulesetSystemFileDescriptor {
  readonly key: string;
  readonly filename: string;
}

/**
 * Structured result returned by pre-action intent affordability evaluation (`evaluateActorIntentAffordability`).
 */
export interface IntentAffordabilityEvaluation {
  readonly allowed: boolean;
  readonly headText?: string | undefined;
  readonly reason?: string | undefined;
}

/** Optional live item activation metadata forwarded to `RulesetContract.resolveItemEffect` (`B3.10`). */
export interface ItemEffectActivationContext {
  readonly itemEntityId?: EntityId | undefined;
  readonly itemCategory?: string | undefined;
  readonly activationType?: 'use_activated' | 'command_word' | 'spell_completion' | 'spell_trigger' | undefined;
  readonly enforceActivationCheck?: boolean | undefined;
  readonly forcedUmdRoll?: number | undefined;
  readonly extraChargesExpended?: number | undefined;
  readonly extraChargesSpent?: number | undefined;
  readonly casterLevelOverride?: number | undefined;
  readonly useActorCasterLevel?: boolean | undefined;
}

/**
 * Domain-Driven Contract implemented by every pluggable Ruleset Cartridge (`src/rulesets/<rulesetId>/`).
 */
export interface RulesetContract {
  readonly id: RulesetId;
  readonly metadata: RulesetMetadata;

  /**
   * Computes effective combat and movement statistics for an actor entity.
   * @param state The current GameState.
   * @param entityId The target entity ID.
   * @returns The computed EffectiveStats.
   */
  getEffectiveActorStats(state: GameState, entityId: EntityId): EffectiveStats;

  /**
   * Resolves a melee attack intent according to the ruleset's combat mechanics.
   * @param state The current GameState.
   * @param intent The MeleeAttackIntent to resolve.
   * @returns The updated GameState and whether the action succeeded.
   */
  resolveMeleeAttack(state: GameState, intent: MeleeAttackIntent): { state: GameState; success: boolean };

  /**
   * Processes pending DamageComponent instances across entities according to ruleset mitigation and vitality rules.
   * @param state The current GameState.
   * @returns The updated GameState.
   */
  processDamage(state: GameState): GameState;

  /**
   * Grants experience points to an entity and processes ruleset level-up thresholds.
   * @param state The current GameState.
   * @param entityId The recipient entity ID.
   * @param amount The XP amount to award.
   * @returns The updated GameState.
   */
  grantActorXp(state: GameState, entityId: EntityId, amount: number): GameState;

  /**
   * Projects player vitals and primary/secondary combat stat sockets for the HUD Vitals Plate.
   * @param state The current GameState.
   * @param playerEntityId The player entity ID.
   * @returns The projected HudVitalsDTO, or null if the player lacks combat components.
   */
  projectHudVitals(state: GameState, playerEntityId: EntityId): HudVitalsDTO | null;

  /**
   * Returns the Campaign Editor activity bar view groups scoped to this ruleset.
   * @param baseGroups The default engine ViewGroups.
   * @returns The ruleset-scoped ViewGroups array.
   */
  getEditorViewGroups(baseGroups: ReadonlyArray<ViewGroup>): ReadonlyArray<ViewGroup>;

  /**
   * Resolves this ruleset's default friendly-fire policy when campaign `rules.combat.friendlyFirePolicy` is omitted.
   * @param state The current GameState.
   * @returns The effective FriendlyFirePolicy for this ruleset.
   */
  resolveFriendlyFirePolicy?(state: GameState): FriendlyFirePolicy;

  /**
   * Optional Cartridge-level condition matrix computing the probability (`0..1`) that a non-companion NPC
   * retaliates against another non-hostile NPC after taking friendly fire.
   * Console defaults to `0` (disabled) when this hook is omitted.
   */
  evaluateNpcFriendlyFireInfightingChance?(
    state: Readonly<GameState>,
    context: NpcFriendlyFireInfightingContext
  ): number;

  /**
   * Optional Cartridge-level spatial template projector returning the exact grid tiles covered by an active
   * targeting mode (e.g. D&D 3.5e 90° cones, lines, bursts, and spreads with wall occlusion) so cursor previews
   * and friendly-fire exposure match execution 1:1.
   */
  computeTargetingPreviewTiles?(
    state: Readonly<GameState>,
    actorId: EntityId,
    originPos: { readonly x: number; readonly y: number; readonly z: number },
    targetPos: { readonly x: number; readonly y: number; readonly z: number }
  ): ReadonlyArray<{ readonly x: number; readonly y: number; readonly z: number }> | undefined;

  /**
   * Returns the list of declarative base registry files loaded from `public/data/rulesets/<rulesetId>/`.
   * Rulesets omitting this hook (or returning `[]`) issue zero base-content fetches.
   * @returns Array of base content file descriptors.
   */
  getBaseContentFiles?(): ReadonlyArray<RulesetBaseFileDescriptor>;

  /**
   * Returns the list of declarative System Content files loaded from `public/data/rulesets/<rulesetId>/`.
   * @returns Array of system file descriptors.
   */
  getSystemContentFiles?(): ReadonlyArray<RulesetSystemFileDescriptor>;

  /**
   * Optional hook to parse and validate raw system content records into the ruleset's typed representation.
   * @param raw The raw system content record map loaded from disk/network.
   * @returns The validated and typed system content record map.
   */
  parseSystemContent?(raw: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>>;

  /**
   * Optional ruleset-specific campaign validator hook invoked during deep campaign validation.
   * @param campaign The campaign document being validated.
   * @returns Array of ruleset-specific validation errors or warnings.
   */
  validateCampaignRuleset?(campaign: Readonly<CampaignData>): ReadonlyArray<ValidationError>;

  /**
   * Optional hook to resolve ruleset-specific skill/interaction verbs (`search`, `unlock`, `disarm`, `heal`, `persuade`, `intimidate`, `feint`).
   * @param state The current GameState.
   * @param intent The ApplyIntent to resolve.
   * @returns Resolved `{ state, success, events }`, or `null` if the verb is not handled by the ruleset.
   */
  resolveSkillVerb?(
    state: GameState,
    intent: ApplyIntent
  ): { state: GameState; success: boolean; events?: readonly GameEvent[] } | null;

  /**
   * Optional hook returning context-valid ruleset verbs for a given target tile or entity.
   * @param state The current GameState.
   * @param sourceEntityId The acting entity ID.
   * @param target The ApplyIntentTarget.
   * @returns Array of valid Verb identifiers.
   */
  getValidRulesetVerbsForTarget?(
    state: GameState,
    sourceEntityId: EntityId,
    target: ApplyIntentTarget
  ): ReadonlyArray<Verb>;

  /**
   * Optional hook validating whether an actor can activate a wand (e.g. Spell Trigger or Use Magic Device DC 20).
   * @param state The current GameState.
   * @param entityId The acting entity ID.
   * @param wandEntityId Optional wand item entity ID being activated.
   * @returns `{ allowed: boolean; state: GameState }`.
   */
  validateWandActivation?(
    state: GameState,
    entityId: EntityId,
    wandEntityId?: EntityId
  ): { allowed: boolean; state: GameState };

  /**
   * Optional hook projecting Monster Lore / ruleset inspection lines for an inspected entity.
   * @param state The current GameState.
   * @param targetEntityId The inspected entity ID.
   * @returns Array of `{ value: string; color: string }` description lines.
   */
  projectInspectLoreLines?(
    state: GameState,
    targetEntityId: EntityId
  ): ReadonlyArray<{ readonly value: string; readonly color: string }>;

  /**
   * Optional hook invoked when an actor enters combat/encounter start to hydrate combat budgets and roll initiative.
   * @param state The current GameState.
   * @param entityId The actor entering combat.
   * @returns Updated GameState.
   */
  onCombatStart?(state: GameState, entityId: EntityId): GameState;

  /**
   * Optional hook invoked at the start of an actor's turn (after status ticks and Console reaction resets).
   * @param state The current GameState.
   * @param entityId The actor whose turn is starting.
   * @returns Updated GameState.
   */
  onActorTurnStart?(state: GameState, entityId: EntityId): GameState;

  /**
   * Optional hook invoked at the end of an actor's turn (after Tier 1 tactical deck advancement).
   * @param state The current GameState.
   * @param entityId The actor whose turn is ending.
   * @returns Updated GameState.
   */
  onActorTurnEnd?(state: GameState, entityId: EntityId): GameState;

  /**
   * Optional hook invoked immediately after an actor completes a single movement step to `(toPos.x, toPos.y)`.
   * @param state The current GameState.
   * @param entityId The moving entity ID.
   * @param fromPos Origin tile coordinate.
   * @param toPos Destination tile coordinate.
   * @param displacementContext Optional Tier 1 displacement policy metadata (forced/teleport/charge/walk).
   * @returns Updated GameState.
   */
  onActorMovementStep?(
    state: GameState,
    entityId: EntityId,
    fromPos: { readonly x: number; readonly y: number },
    toPos: { readonly x: number; readonly y: number },
    displacementContext?: DisplacementContext
  ): GameState;

  /**
   * Optional hook returning the ruleset-specific `MovementModes` profile for an entity.
   * @param state The current GameState.
   * @param entityId The actor entity ID.
   */
  getEntityMovementModes?(state: GameState, entityId: EntityId): MovementModes | undefined;

  /**
   * Optional hook checking whether an AI actor can and should execute an explicit Charge action against `defenderId`.
   * @param state The current GameState.
   * @param attackerId The charging actor entity ID.
   * @param defenderId The hostile target entity ID.
   */
  evaluateCombatChargeIntent?(state: GameState, attackerId: EntityId, defenderId: EntityId): boolean;

  /**
   * Optional hook resolving ruleset-specific action budget consumption and turn energy cost (`0` if turn continues, `> 0` if turn ends).
   * @param state The current GameState (after intent execution).
   * @param intent The intent being applied.
   * @param baseEnergyCost The baseline energy cost computed by Console.
   * @param preActionState Optional GameState snapshot captured before the intent handler executed.
   * @returns Updated GameState and effective energy cost.
   */
  resolveActionEnergyCost?(
    state: GameState,
    intent: Intent,
    baseEnergyCost: number,
    preActionState?: GameState
  ): { readonly state: GameState; readonly energyCost: number };

  /**
   * Optional hook returning a structured affordability evaluation (`allowed`, compact `headText`
   * for above-actor sprite feedback, and detailed `reason` for Chronicle logging) for a candidate
   * Intent during an actor's active turn.
   * @param state The current GameState.
   * @param intent Candidate Intent to evaluate.
   * @returns Structured `IntentAffordabilityEvaluation`.
   */
  evaluateActorIntentAffordability?(state: GameState, intent: Intent): IntentAffordabilityEvaluation;

  /**
   * Optional hook checking whether an actor currently has sufficient intra-turn action resources
   * to execute a candidate Intent during their active turn.
   * @param state The current GameState.
   * @param intent Candidate Intent to check.
   * @returns True if the actor can currently perform the intent.
   */
  canActorPerformIntent?(state: GameState, intent: Intent): boolean;

  /**
   * Optional hook returning true if the actor has already expended any movement or action
   * resources during their current turn.
   * @param state The current GameState.
   * @param entityId The acting entity ID.
   * @returns True if the actor has already acted or moved this turn.
   */
  hasActorActedThisTurn?(state: GameState, entityId: EntityId): boolean;

  /**
   * Optional hook returning true if the actor is mid-way through a multi-step movement pool
   * that still has remaining movement distance in their active turn.
   * @param state The current GameState.
   * @param entityId The acting entity ID.
   * @returns True if the actor still has an active in-progress move pool.
   */
  hasActorMovementInProgress?(state: GameState, entityId: EntityId): boolean;

  /**
   * Optional hook inspecting an aimed action at `targetPos` to determine whether it requires choosing
   * a sub-target on the targeted entity (e.g., a specific weapon across N hands, armor vs shield, or
   * a natural weapon limb such as a dragon's bite/claw/wing/tail).
   *
   * @param state The current GameState (with targetingMode cleared).
   * @param actorId The acting entity ID.
   * @param targetPos Confirmed target coordinates.
   * @param context Active TargetingContext metadata.
   * @returns Sub-target candidate list and metadata, or `null` if the action does not target sub-targets.
   */
  collectSubTargetCandidates?(
    state: GameState,
    actorId: EntityId,
    targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
    context: TargetingContext
  ): {
    readonly requiresSubTarget: boolean;
    readonly targetEntityId?: EntityId | undefined;
    readonly promptTitle?: string | undefined;
    readonly candidates: ReadonlyArray<SubTargetCandidateDTO>;
  } | null;

  /**
   * Optional hook invoked by Tier 1 inventory/equipment systems after an actor equips, unequips,
   * picks up, or drops an item so cartridges can resync gear-dependent derived components (e.g. resource pools).
   *
   * @param state Current GameState after the gear mutation.
   * @param actorId Actor whose carried/equipped gear changed.
   * @returns Updated GameState.
   */
  onActorGearChanged?(state: GameState, actorId: EntityId): GameState;

  /**
   * Optional hook invoked by Tier 1 invariant tracking when an actor's oath/vow/invariant
   * state transitions between `'active'` and `'violated'` (e.g. gear breach or atonement).
   *
   * @param state Current GameState after the invariant track transition.
   * @param actorId Actor whose invariant track changed.
   * @param trackId Identifier of the transitioned track.
   * @param newStatus Resulting status (`'active'` or `'violated'`).
   * @returns Updated GameState.
   */
  onActorInvariantStateChanged?(
    state: GameState,
    actorId: EntityId,
    trackId: string,
    newStatus: 'active' | 'violated'
  ): GameState;

  /**
   * Optional hook resolving an aimed targeting action (e.g. spell cast or targeted ability) confirmed at `targetPos`.
   * @param state The current GameState (with targetingMode already cleared).
   * @param actorId The acting entity ID.
   * @param targetPos The confirmed world tile coordinates.
   * @param context The active TargetingContext metadata.
   * @returns Updated GameState and whether the aimed action succeeded/consumed an action.
   */
  resolveAimedAction?(
    state: GameState,
    actorId: EntityId,
    targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
    context: TargetingContext
  ): { readonly state: GameState; readonly success: boolean };

  /**
   * Optional hook resolving a ruleset-specific `UseAbilityIntent` (e.g., class or domain resource-pool abilities).
   * Returns `null` if the intent is not handled by the ruleset.
   *
   * @param state The current GameState.
   * @param intent The UseAbilityIntent to resolve.
   * @returns `{ state, success }` or `null`.
   */
  resolveUseAbility?(
    state: GameState,
    intent: UseAbilityIntent
  ): { readonly state: GameState; readonly success: boolean } | null;

  /**
   * Optional hook returning ruleset-resolved spatial footprint, reach, size rank, and traversal flags.
   *
   * @param state The current GameState.
   * @param entityId The actor entity ID.
   * @param facing Optional movement facing used to orient non-square footprints.
   */
  resolveActorSpatialProfile?(state: GameState, entityId: EntityId, facing?: CardinalFacing): ActorSpatialProfile;

  /**
   * Optional hook synchronizing an entity's PositionComponent footprint and spatial index after spawn or size change.
   *
   * @param state The current GameState.
   * @param entityId The entity ID to synchronize.
   */
  syncActorSpatialFootprint?(state: GameState, entityId: EntityId): GameState;

  /**
   * Optional hook invoked whenever one or more full game hours elapse on the world clock
   * (e.g., hourly nonlethal natural healing).
   *
   * @param state The current GameState.
   * @param hoursElapsed Positive integer count of hours crossed.
   * @returns Updated GameState.
   */
  onWorldHourElapsed?(state: GameState, hoursElapsed: number): GameState;

  /**
   * Optional hook returning the number of hands/limbs required to wield/equip an item (and optional block reason if unwieldable).
   */
  resolveItemHandRequirement?(
    state: GameState,
    entityId: EntityId,
    itemEntityId: EntityId
  ): { readonly requiredHands: number; readonly blockedReason?: string };

  /**
   * Optional hook returning the ruleset's canonical multi-denomination currency configuration
   * when a campaign's `rules.json` does not supply an explicit override.
   */
  getDefaultCurrencyConfig?(): CurrencyConfig;

  /**
   * Optional hook returning the ruleset's default diurnal world clock & turn-unit configuration
   * (`campaign.rules.worldClock` overrides).
   */
  getDefaultWorldClockConfig?(): WorldClockConfig;

  /**
   * Optional hook allowing a ruleset cartridge to adjust shop buy/sell pricing
   * (e.g. Appraise accuracy, Charisma/Diplomacy discounts, Alignment/Guild bias).
   */
  evaluateTradePriceModifier?(state: GameState, context: TradePriceModifierContext): TradePriceModifierResult | null;

  /**
   * Optional hook declaring the social haggling actions exposed in the Trade UI for this ruleset.
   */
  getTradeSocialActions?(): ReadonlyArray<TradeSocialActionDescriptor>;

  /**
   * Optional hook resolving a cartridge-specific social haggle skill check during trade
   * (`appraise`, `diplomacy`, `bluff`, `intimidate`).
   */
  resolveTradeSocialSkill?(
    state: GameState,
    actorId: EntityId,
    npcId: EntityId,
    skillId: string
  ): TradeSocialSkillResult | null;

  /**
   * Optional hook evaluating a skill check triggered inside branching dialogue nodes (`skill_check`).
   */
  evaluateDialogueSkillCheck?(
    state: GameState,
    actorId: EntityId,
    npcId: EntityId | undefined,
    skillId: string,
    dc: number
  ): DialogueSkillCheckResult;

  /**
   * Optional hook returning an actor's static skill modifier for declarative `skill_modifier` predicates.
   */
  getActorSkillModifier?(state: Readonly<GameState>, actorId: EntityId, skillId: string): number;

  /**
   * Optional hook invoked at the end of `spawnEntity` to hydrate ruleset components,
   * combat HP/BAB/level, and spatial footprints from templates and archetypes.
   */
  onEntitySpawned?(state: GameState, entityId: EntityId): GameState;

  /**
   * Optional hook computing kill XP reward according to ruleset laws (e.g. DMG Table 2-6 CR vs ECL).
   */
  resolveKillXpReward?(state: Readonly<GameState>, killerId: EntityId, victimId: EntityId): number;

  /**
   * Optional hook invoked when a party or camp is surprised during an ambush (e.g., applying `'flat_footed'`).
   */
  onAmbushSurprise?(state: GameState, surprisedEntityIds: ReadonlyArray<EntityId>): GameState;

  /**
   * Optional hook resolving a secondary saving throw stage on an active multi-stage status effect (e.g., 10-turn poison secondary damage).
   */
  resolveStatusSecondaryStage?(
    state: GameState,
    entityId: EntityId,
    activeEffect: ActiveStatusEffect,
    statusDef: StatusEffectDefinition
  ): { readonly state: GameState; readonly resisted: boolean };

  /**
   * Optional hook resolving a scheduled stage transition on an active `StatusProgressionState`
   * (e.g., disease incubation onset, daily recovery save, or secondary poison save).
   */
  resolveStatusProgressionStage?(
    state: GameState,
    entityId: EntityId,
    activeEffect: ActiveStatusEffect,
    statusDef: StatusEffectDefinition | undefined
  ): StatusProgressionTickResult;

  /**
   * Optional hook evaluating ruleset-specific locks, caster-level checks, or resistance checks
   * before Console purges an `ActiveStatusEffect` matching a required tag.
   */
  tryPurgeStatusEffect?(
    state: GameState,
    entityId: EntityId,
    activeEffect: ActiveStatusEffect,
    context: StatusPurgeAttemptContext
  ): StatusPurgeAttemptResult;

  /**
   * Optional hook checking whether an actor is exempt from underwater breath depletion / drowning
   * (e.g., `trait:water_breathing`, `type:undead`, `type:construct`, or nonability CON).
   */
  isActorImmuneToDrowning?(state: Readonly<GameState>, entityId: EntityId): boolean;

  /**
   * Optional hook computing an actor's maximum breath-holding capacity in rounds (e.g., `2 * CON` in D&D 3.5e).
   */
  getActorMaxBreathTurns?(state: Readonly<GameState>, entityId: EntityId): number;

  /**
   * Optional hook invoked when a world-owned crossing entity beneath an occupant is cut, destroyed, or melted,
   * dropping the non-flying occupant into the underlying hazard tile (`x, y`).
   */
  onCrossingCollapsedForOccupant?(state: GameState, occupantId: EntityId, x: number, y: number): GameState;

  /**
   * Optional hook invoked when a non-player entity dies at `(x, y)` before removal (e.g., spawning an arcane caster's spellbook).
   */
  onEntityDied?(state: GameState, victimId: EntityId, x: number, y: number, killerId?: EntityId): GameState;

  /**
   * Optional before-frame causal interception point invoked before an `InteractionFrame` is appended
   * to an active `InteractionChain`. May modify state or veto (`prevented: true`) the frame without mutating the chain.
   */
  beforeInteractionFrame?(
    state: GameState,
    chain: InteractionChain,
    frame: InteractionFrame
  ): { readonly state: GameState; readonly prevented: boolean; readonly reason?: string | undefined };

  /**
   * Optional cartridge hook to project ruleset-native combat stats into the HUD Inspect panel
   * (e.g., D&D 3.5e HP, Full/Touch/Flat-Footed AC, BAB, and Fort/Ref/Will saves) instead of Classic ATK/DEF.
   */
  readonly projectInspectStats?: (
    state: GameState,
    targetEntityId: EntityId
  ) => ReadonlyArray<{
    readonly label: string;
    readonly value: string;
    readonly color?: string | undefined;
  }>;

  /**
   * Optional cartridge hook to compute an actor's effective interaction reach (in Chebyshev footprint tiles)
   * for a physical/touch verb (e.g., evaluating `interaction_reach_tiles` StatModifiers from Mage Hand).
   */
  readonly resolveInteractionReachTiles?: (
    state: GameState,
    actorId: EntityId,
    verb: Verb,
    baseReachTiles: number,
    toolEntityId?: EntityId
  ) => number;

  /**
   * Optional cartridge hook to apply a ruleset-native item or ability effect (such as `spell:<spellId>`
   * on potions, scrolls, wands, and staves). Returns `null` if unhandled by the ruleset.
   */
  readonly resolveItemEffect?: (
    state: GameState,
    userId: EntityId,
    effectId: string,
    itemName: string,
    explicitTargetId?: EntityId,
    activationContext?: ItemEffectActivationContext
  ) => GameState | null;

  /**
   * Optional hook invoked immediately after an `ActiveStatusEffect` expires and is removed
   * from an entity's `StatusEffectsComponent`.
   */
  onStatusEffectExpired?(state: GameState, entityId: EntityId, expiredEffect: ActiveStatusEffect): GameState;

  /**
   * Optional hook projecting unified active effects (timed statuses, conditions, form overlays,
   * and spatial emanation auras) for HUD Vitals, Inspect, and Character Sheet rendering.
   */
  projectActiveEffects?(state: Readonly<GameState>, entityId: EntityId): ReadonlyArray<ActiveEffectDisplayDTO>;

  /**
   * Optional hook measuring tactical 3D distance in feet between two grid voxels `(x1, y1, z1)` and `(x2, y2, z2)`.
   */
  measureDistance3DFt?(x1: number, y1: number, z1: number, x2: number, y2: number, z2: number): number;

  /**
   * Optional hook computing elevation-based combat modifiers (such as D&D 3.5e `+1 High Ground` melee bonus).
   */
  evaluateElevationCombatModifiers?(
    state: Readonly<GameState>,
    attackerId: EntityId,
    defenderId: EntityId
  ): { readonly attackBonus: number; readonly label?: string | undefined };

  /**
   * Optional hook resolving ruleset-specific falling impact when gravity drops an actor across `fellLevels` Z strata.
   */
  onEntityFallLanded?(
    state: GameState,
    entityId: EntityId,
    fellLevels: number,
    landX: number,
    landY: number,
    landZ: number
  ): GameState;

  /**
   * Optional hook validating or resolving skill checks (such as Climb) when an actor adjusts Z altitude manually.
   */
  canActorAdjustAltitude?(
    state: GameState,
    entityId: EntityId,
    dz: number,
    targetX: number,
    targetY: number,
    targetZ: number
  ): { readonly allowed: boolean; readonly reason?: string | undefined };

  /**
   * Optional hook evaluating whether `listenerId` can comprehend and speak with `speakerId`
   * in `effectiveLanguageIds` (accounting for race languages, Speak Language ranks, and active
   * communication spells/telepathy).
   */
  evaluateLanguageComprehension?(
    state: Readonly<GameState>,
    listenerId: EntityId,
    speakerId: EntityId,
    effectiveLanguageIds: ReadonlyArray<string>
  ): LanguageComprehensionResult;

  /**
   * Optional hook resolving a hostile or forceful `shove` maneuver (e.g. stationary Bull Rush knockback in D&D 3.5e).
   */
  resolveShove?(state: GameState, actorId: EntityId, targetEntityId: EntityId): ShoveResolutionResult;

  /**
   * Optional hook resolving an active `GameState.pendingReactionPrompt` decision (`optionId` or `'decline'`).
   */
  resolvePendingReactionPrompt?(state: GameState, chosenOptionId: string): GameState;

  /**
   * Optional hook evaluating the stacked ruleset `StatModifier` total for an arbitrary
   * `targetStat` key (such as `'work_rate_multiplier'`) without leaking ruleset schemas to Tier 1.
   */
  evaluateStatModifierTotal?(state: Readonly<GameState>, entityId: EntityId, targetStat: string): number;

  /**
   * Optional hook projecting a Console directed opinion score (`-100..100`) and any active non-destructive
   * status-effect attitude floors onto the ruleset's 5-step Attitude ladder (`§K.3`).
   */
  projectAttitudeFromOpinion?(
    state: Readonly<GameState>,
    observerId: EntityId,
    targetId: EntityId,
    opinionScore: number
  ): AttitudeProjectionResult;

  /**
   * Optional hook gating which diegetic social cues `observerId` can discern about `subjectId`
   * (e.g., passive Take-10 Sense Motive / Knowledge checks combined with persisted investigation discoveries).
   */
  evaluateSocialInsightAccess?(
    state: Readonly<GameState>,
    observerId: EntityId,
    subjectId: EntityId
  ): SocialInsightAccessResult;

  /**
   * Optional hook determining whether a dying actor suffers mortal death, departs to an afterlife plane,
   * is banished to its native plane, reforms via phylactery, or suffers soul destruction.
   */
  resolveActorDeathDisposition?(
    state: Readonly<GameState>,
    victimId: EntityId,
    killerId?: EntityId,
    causeOfDeath?: string
  ): ActorDeathDispositionResult;

  /**
   * Optional hook allowing a Cartridge to mold grudge opinion penalties, permanent forgiveness thresholds,
   * and grudge-to-attitude step-down rules per actor/context (e.g., via ruleset modifiers, feats, or ethos).
   */
  resolveGrudgePolicy?(state: Readonly<GameState>, observerId: EntityId, targetId: EntityId): GrudgePolicyResult;

  /**
   * Optional hook invoked immediately after `restoreDeceasedActorToWorld` re-hydrates an archived actor
   * so the active Cartridge can sanitize ruleset-specific lethal conditions or transient death state.
   */
  onActorResurrected?(state: GameState, entityId: EntityId): GameState;

  /**
   * Optional hook invoked when an initially hesitant/reluctant deceased soul agrees to return to life
   * after player persuasion in `deceased_soul_dialogue.ts` (`M221A`).
   */
  onDeceasedSoulAcceptedResurrection?(
    state: GameState,
    request: {
      readonly casterEntityId: EntityId;
      readonly deceasedEntityId: EntityId;
      readonly spellId: string;
      readonly casterLevel: number;
      readonly targetPos?: { readonly x: number; readonly y: number; readonly z?: number | undefined } | undefined;
    }
  ): GameState;

  /**
   * Optional hook evaluating biological, ontological, or ruleset eligibility for a social interaction category
   * (`'general' | 'romance' | 'intimacy' | 'reproduction' | 'taming'`, `§Q.1`).
   */
  evaluateInterpersonalEligibility?(
    state: Readonly<GameState>,
    initiatorId: EntityId,
    targetId: EntityId,
    category: 'general' | 'romance' | 'intimacy' | 'reproduction' | 'taming',
    options?: Readonly<{ readonly bypassOntologyGate?: boolean | undefined }>
  ): InterpersonalEligibilityResult;

  /**
   * Optional hook evaluating whether an interaction along an exclusivity dimension (`'emotional' | 'physical'`)
   * between `initiatorId` and `targetId` breaches any existing bond held by either participant (`§Q.2`).
   */
  evaluateBondExclusivityBreach?(
    state: Readonly<GameState>,
    initiatorId: EntityId,
    targetId: EntityId,
    dimension: 'emotional' | 'physical'
  ): ReadonlyArray<BondExclusivityBreach>;

  /**
   * Optional hook evaluating a committed/witnessed deed against the actor's religious alignment/deity ethos (`M206`).
   */
  evaluateDeedAgainstReligion?(
    state: Readonly<GameState>,
    deed: DeedEvaluationPayload
  ): RulesetReligionDeedOutcome | null;

  /**
   * Optional hook evaluating a committed/witnessed deed against active ruleset vow/oath invariant rules (`M206`).
   */
  evaluateDeedAgainstInvariants?(
    state: Readonly<GameState>,
    deed: DeedEvaluationPayload
  ): ReadonlyArray<RulesetInvariantDeedBreach>;

  /**
   * Optional hook projecting ruleset-specific Layer A semantic tags (e.g. `type:undead`, `subtype:evil`, `alignment:le`)
   * for an actor without leaking Cartridge schemas into Tier 1 (`M208`).
   */
  projectActorSemanticTags?(state: Readonly<GameState>, entityId: EntityId): ReadonlyArray<string>;

  /**
   * Optional hook resolving a ruleset-authored `DeityDefinition` by ID when not overridden in `state.campaign.deities` (`M209`).
   */
  resolveDeityDefinition?(state: Readonly<GameState>, deityId: string): DeityDefinition | undefined;

  /**
   * Optional hook returning all ruleset-authored `DeityDefinition` entries keyed by deity ID (`M223`).
   */
  resolveAllDeities?(campaign: Readonly<CampaignData>): Readonly<Record<string, DeityDefinition>>;

  /**
   * Optional hook resolving the 5-tier command authority level (`'none' | 'broad_delegation' | 'schedule_and_policy' | 'tactical_directive' | 'direct_control'`)
   * that `leaderId` currently exercises over `targetId` (`§S.1 #5`, `§S.2 #2`, `M211`).
   */
  resolveCommandAuthority?(state: Readonly<GameState>, leaderId: EntityId, targetId: EntityId): CommandGranularityTier;

  /**
   * Optional hook resolving the full multi-domain (`battle`, `work`, `schedule`, `mount`) command authority
   * and capability profile that `leaderId` exercises over `targetId` (`M211`).
   */
  resolveCommandAuthorityProfile?(
    state: Readonly<GameState>,
    leaderId: EntityId,
    targetId: EntityId
  ): CommandAuthorityProfile;

  /**
   * Optional hook resolving a ruleset-authored `LifeStageTable` by ID when not overridden in `state.campaign.stageTables` (`M212`).
   */
  resolveLifeStageTable?(state: Readonly<GameState>, stageTableId: string): LifeStageTable | undefined;

  /**
   * Optional hook returning ruleset-authored `SpeciesCompatibilityRule`s merged beneath campaign overrides (`M212`).
   */
  resolveSpeciesCompatibilityRules?(state: Readonly<GameState>): ReadonlyArray<SpeciesCompatibilityRule>;

  /**
   * Optional hook returning dynamically active Layer-3 runtime `SpeciesCompatibilityRule` overrides
   * projected by active ruleset abilities, curses, or templates (`Task 222.6`).
   */
  resolveRuntimeSpeciesCompatibilityRules?(
    state: Readonly<GameState>,
    parentAId?: EntityId,
    parentBId?: EntityId
  ): ReadonlyArray<RuntimeSpeciesCompatibilityRuleEntry>;

  /**
   * Optional hook returning actor-scoped settlement economy adjustments (e.g. category GP-limit step shifts
   * from *Resourceful Buyer* / regional feats) without mutating shared area state (`Gap 34`).
   */
  resolveActorSettlementEconomyModifiers?(
    state: Readonly<GameState>,
    actorId: EntityId,
    context: {
      readonly areaId: string;
      readonly transactionKind: 'buy' | 'sell' | 'lookup';
    }
  ): ActorSettlementEconomyModifiers;

  /**
   * Optional hook returning ruleset/feat-granted social actions available to `initiatorId` (`Gap 35`).
   */
  resolveActorSocialActions?(
    state: Readonly<GameState>,
    initiatorId: EntityId,
    targetId: EntityId
  ): ReadonlyArray<SocialActionDefinition>;

  /**
   * Optional hook returning ruleset-specific actor diagnostics and modifier provenance
   * for the Dev Console Actor & ECS Inspector (`M228`).
   */
  getDebugActorDiagnostics?(state: Readonly<GameState>, entityId: EntityId): DebugActorDiagnosticsDTO | null;

  /**
   * Optional hook restoring ruleset-specific resources (e.g., spell slots, rest recovery)
   * when `DebugHealAndRestore` runs (`M228`).
   */
  restoreActorResourcesForDebug?(state: GameState, entityId: EntityId): GameState;

  /**
   * Optional hook returning the cumulative XP required to reach `targetLevel` for `entityId`
   * (used by debug progression commands and rulesets with formulaic XP curves).
   */
  getXpThresholdForLevel?(state: Readonly<GameState>, entityId: EntityId, targetLevel: number): number;

  /**
   * Optional hook resolving a dynamic attitude check shift (e.g., Diplomacy DC ladder / *Social Agility*)
   * into a bounded attitude outcome and optional temporary two-phase regression (`Gap 35`).
   */
  resolveSocialAttitudeShift?(
    state: Readonly<GameState>,
    request: {
      readonly actorId: EntityId;
      readonly targetId: EntityId;
      readonly actionDef: SocialActionDefinition;
      readonly checkTotal: number;
      readonly startingAttitude: AttitudeTier;
    }
  ): {
    readonly success: boolean;
    readonly shiftedAttitude?: AttitudeTier | undefined;
    readonly durationTurns?: number | undefined;
    readonly postExpiryAttitude?: AttitudeTier | undefined;
    readonly postExpiryDurationTurns?: number | undefined;
    readonly message?: string | undefined;
  } | null;

  /**
   * Optional hook resolving ruleset-specific biological reproduction parameters (additive `fertility`/`virility`,
   * species keys, gestation multiplier, or ontological block reason) for `resolveReproductionAttempt` (`M212`).
   */
  resolveReproductionParams?(
    state: Readonly<GameState>,
    parentAId: EntityId,
    parentBId: EntityId,
    options?: Readonly<{ readonly bypassOntologyGate?: boolean | undefined }>
  ): RulesetReproductionParams;

  /**
   * Optional hook invoked after Tier 1 spawns a newborn actor so the Cartridge can hydrate `raceId`
   * and apply inherited SRD templates (e.g. `half_dragon_red`, `half_celestial`) (`M212`).
   */
  onOffspringSynthesized?(state: GameState, offspringId: EntityId, context: OffspringSynthesisContext): GameState;

  /**
   * Optional hook resolving ruleset-specific beast taming checks (`'wild_empathy' | 'rear_wild'`) routed from `executeSocialAction` (`M212`).
   */
  resolveTamingCheck?(
    state: GameState,
    handlerId: EntityId,
    targetId: EntityId,
    mode: 'wild_empathy' | 'rear_wild'
  ): RulesetTamingCheckOutcome;

  /**
   * Optional hook querying whether an actor currently possesses an active declarative `RuleOverride` matching `ruleKey` (`M212`).
   */
  hasActiveRuleOverride?(state: Readonly<GameState>, entityId: EntityId, ruleKey: string): boolean;

  /**
   * Optional hook projecting an actor's effective ruleset-level semantic tags (e.g. D&D 3.5e DAG `selfTags`)
   * for Tier 1 tag-gated systems like capture snares and capability checks (`M212`).
   */
  resolveActorEffectiveTags?(state: Readonly<GameState>, entityId: EntityId): ReadonlyArray<string>;

  /**
   * Optional hook projecting ruleset-specific legacy summary lines (e.g. D&D 3.5e class/level tracks, ECL, alignment,
   * patron deity) for `LegacySummaryDTO` without Console UI branching on `rulesetId` (`M213`).
   */
  resolveLegacySummaryLines?(state: Readonly<GameState>, entityId: EntityId): ReadonlyArray<string>;

  /**
   * Optional hook resolving custom `ItemOverlayEntry` records for a storied or bonded `ItemLegacyComponent`
   * (e.g. future D&D 3.5e Weapons of Legacy level-gated progression tables and personal costs) (`M213`).
   */
  resolveItemLegacyOverlay?(
    state: Readonly<GameState>,
    itemEntityId: EntityId,
    legacy: ItemLegacyComponent,
    wielderEntityId?: EntityId
  ): ReadonlyArray<ItemOverlayEntry> | undefined;

  /**
   * Optional hook resolving a ruleset-authored `SettlementCategoryDefinition` by ID when not overridden in `state.campaign.settlementCategories` (`M214`).
   */
  resolveSettlementCategory?(state: Readonly<GameState>, categoryId: string): SettlementCategoryDefinition | undefined;

  /**
   * Optional hook returning all ruleset-authored `SettlementCategoryDefinition`s (`M214`).
   */
  resolveAllSettlementCategories?(state: Readonly<GameState>): Readonly<Record<string, SettlementCategoryDefinition>>;

  /**
   * Optional hook resolving a ruleset-authored `DemographicProfileDefinition` by ID when not overridden in `state.campaign.demographicProfiles` (`M214`).
   */
  resolveDemographicProfile?(state: Readonly<GameState>, profileId: string): DemographicProfileDefinition | undefined;

  /**
   * Optional hook returning all ruleset-authored `DemographicProfileDefinition`s (`M214`).
   */
  resolveAllDemographicProfiles?(state: Readonly<GameState>): Readonly<Record<string, DemographicProfileDefinition>>;

  /**
   * Optional hook evaluating whether an actor is eligible to officiate a clergy rite for `targetDeityId` (`M219`).
   */
  canActorOfficiateRite?(
    state: Readonly<GameState>,
    officiantId: EntityId,
    targetDeityId?: string
  ): { readonly eligible: boolean; readonly reason?: string | undefined } | undefined;

  /**
   * Optional hook resolving a contested actor-binding or summon-control check (`M219`).
   */
  resolveActorControlContest?(state: GameState, request: ActorControlContestRequest): ActorControlContestResult | null;

  /**
   * Optional hook resolving an actor's natural healing rate, multiplier, and bleed negation profile (`M219`).
   */
  resolveActorVitalityProfile?(
    state: GameState,
    entityId: EntityId
  ): {
    readonly naturalHealingPerRound: number;
    readonly healingRateMultiplier: number;
    readonly negateBleed: boolean;
    readonly sourcePaths: ReadonlyArray<string>;
  };

  /**
   * Optional hook evaluating an actor's downed/dying vs dead state when HP drops to `<= 0` (`M219`).
   */
  evaluateActorDownedState?(
    state: Readonly<GameState>,
    victimId: EntityId,
    newHp: number,
    killerId?: EntityId,
    causeOfDeath?: string
  ): {
    readonly vitalityState: 'alive' | 'dying' | 'stable' | 'dead';
    readonly isDead: boolean;
    readonly deathThresholdHp: number;
  };

  /**
   * Optional hook resolving a dying actor's per-round stabilization check (`M219`).
   */
  evaluateActorStabilizationTick?(
    state: GameState,
    entityId: EntityId
  ): {
    readonly state: GameState;
    readonly outcome?: 'stabilized' | 'bleeding' | 'dead' | undefined;
    readonly stabilized?: boolean | undefined;
    readonly died?: boolean | undefined;
    readonly hpDelta?: number | undefined;
    readonly message?: string | undefined;
  };

  /**
   * Optional hook returning active cartridge-specific condition flag IDs (e.g. `'paralyzed'`,
   * `'unconscious'`, `'dying'`) so Tier 1 `resolveActorConditionSemantics()` enforces movement,
   * action, and turn-skip semantics uniformly without importing cartridge internals.
   */
  getActorConditionFlagIds?(state: Readonly<GameState>, entityId: EntityId): ReadonlyArray<string>;

  /**
   * Optional hook allowing a ruleset cartridge to permit an actor to traverse an in-bounds
   * solid non-hazard obstacle tile (e.g. Phase Door, Ethereal Jaunt, or incorporeal wall passage).
   */
  canActorPassSolidObstacle?(
    state: Readonly<GameState>,
    entityId: EntityId,
    tileDef: TileDefinition,
    x: number,
    y: number,
    z: number
  ): boolean;

  /**
   * Optional hook returning an actor's current carried weight and maximum carry weight limit in pounds (`M219`).
   */
  resolveActorCarryWeightLimitLbs?(
    state: Readonly<GameState>,
    entityId: EntityId
  ): { readonly currentWeightLbs: number; readonly maxWeightLbs: number } | undefined;

  /**
   * Optional hook returning an actor's breath-holding and suffocation damage profile (`M219`).
   */
  resolveActorBreathProfile?(
    state: Readonly<GameState>,
    entityId: EntityId
  ):
    | {
        readonly maxBreathTurns?: number | undefined;
        readonly suffocationDamage?: number | undefined;
        readonly immuneToDrowning?: boolean | undefined;
      }
    | undefined;

  /**
   * Optional hook providing ruleset-specific settlement civic role definitions (`M219`).
   */
  getSettlementRoleDefinitions?(campaign: Readonly<CampaignData>): Readonly<Record<string, SettlementRoleDefinition>>;

  /**
   * Optional hook resolving a cartridge-backed default `HusbandryProfile` (e.g. from an actor's race)
   * when its `EntityTemplate` omits an explicit `husbandryProfile`.
   */
  resolveActorHusbandryProfile?(state: Readonly<GameState>, entityId: EntityId): HusbandryProfile | undefined;

  /**
   * Optional hook providing Cartridge Zod schemas overlaid by the Campaign Editor & Reference Indexer
   * onto `/entities/<id>/rulesetData`, `/items/<id>`, and `/rules/rulesetOptions` (`M226`).
   */
  getRulesetDataSchemas?(): RulesetEditorSchemas;

  /**
   * Optional hook providing Cartridge-specific reference dropdown options (e.g. prefixed `spell:<id>`
   * entries for `'effect'` lookups) consumed by both UI dropdowns and `campaign_link_auditor.ts` (`M226`).
   */
  getReferenceOptions?(doc: CampaignData, kind: EditorReferenceKind): ReadonlyArray<string> | null;

  /**
   * Optional hook supplying Cartridge-specific starter entities, equipment slots, friendly-fire policy,
   * and default ruleset options consumed by `createBlankSlateCampaign()` (`M226`).
   */
  createBlankSlateSeed?(): RulesetBlankSlateSeed;

  /**
   * Optional hook returning ruleset-derived corpse harvest yield overrides (custom item ID, name,
   * valuation, extra tags, and flat metadata) captured while the slain victim is still in ECS.
   */
  resolveCorpseHarvestProfiles?(
    state: Readonly<GameState>,
    victimId: EntityId
  ): ReadonlyArray<CorpseHarvestYieldOverride>;

  /**
   * Optional hook invoked when a workshop crafting bill completes so ruleset cartridges can stamp
   * parameterized crafted outputs (or apply ruleset checks/penalties) without leaking rules to Tier 1.
   */
  onWorkshopRecipeCompleted?(
    state: GameState,
    params: {
      readonly workshopId: EntityId;
      readonly workerId: EntityId;
      readonly bill: CraftingBill;
      readonly recipe: CraftingRecipe;
      readonly spawnedItemIds: ReadonlyArray<EntityId>;
      readonly consumedIngredientMetadata: ReadonlyArray<PrimitiveMetadataRecord>;
    }
  ): {
    readonly state: GameState;
    readonly handled?: boolean | undefined;
    readonly messages?: ReadonlyArray<string> | undefined;
  };

  /**
   * Optional hook invoked when a consumable or organic item is consumed (`eat`, `drink`, `apply`)
   * immediately before charge decrement or entity removal so cartridges can read item metadata.
   */
  readonly onItemConsumed?: (
    state: GameState,
    params: {
      readonly consumerId: EntityId;
      readonly targetId: EntityId;
      readonly itemEntityId: EntityId;
      readonly verb: 'eat' | 'drink' | 'apply';
    }
  ) => GameState;

  /**
   * Optional hook invoked during field ticks for living fighter occupants standing inside a field
   * that declares a `hazardPayloadId` (excluding `damage_exceeds_con` hazards triggered on injury).
   */
  readonly onFieldOccupantTick?: (
    state: GameState,
    params: {
      readonly fieldEntityId: EntityId;
      readonly fieldDef: FieldDefinition;
      readonly fieldComponent: FieldComponent;
      readonly occupantId: EntityId;
      readonly interaction?: InteractionChain | undefined;
    }
  ) => GameState;

  /**
   * Optional hook invoked when a thrown projectile impacts a target entity or tile, allowing
   * ruleset cartridges to resolve declarative dice, splash damage, saves, secondary burn,
   * area statuses, acoustic pulses, or field deployments without leaking rules to Tier 1.
   */
  readonly onProjectileImpact?: (
    state: GameState,
    params: {
      readonly throwerId: EntityId;
      readonly itemEntityId: EntityId;
      readonly itemComp: ItemComponent;
      readonly itemDef: ItemDefinition;
      readonly impactX: number;
      readonly impactY: number;
      readonly impactZ: number;
      readonly hitEntityId?: EntityId | undefined;
      readonly missed: boolean;
      readonly interaction?: InteractionChain | undefined;
    }
  ) => { readonly state: GameState; readonly handled: boolean };

  /**
   * Optional hook invoked when a creature triggers a `TrapComponent` carrying a `storedSpellPayload`
   * (e.g., *Glyph Seal* / *Greater Glyph Seal* / *Glyph of Warding*).
   */
  readonly onSpellTrapTriggered?: (
    state: GameState,
    params: {
      readonly trapEntityId: EntityId;
      readonly trap: TrapComponent;
      readonly payload: ItemOverlayStoredSpellPayload;
      readonly triggererId: EntityId;
      readonly x: number;
      readonly y: number;
      readonly z: number;
    }
  ) => GameState;

  /**
   * Optional ruleset-native Tactical Stance Groups (e.g. D&D 3.5e `gaze_defense`) accepted by
   * `validateTacticalDoctrineComponent` without top-level module-init registration side effects.
   */
  readonly builtInStanceGroups?: Readonly<Record<string, ReadonlyArray<string>>> | undefined;

  /**
   * Optional pre-step movement gate invoked before an actor voluntarily moves onto `toPos`
   * (e.g., *Antilife Shell*, *Repulsion*, or declarative approach wards).
   */
  evaluateMovementStep?(
    state: GameState,
    entityId: EntityId,
    fromPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
    toPos: { readonly x: number; readonly y: number; readonly z?: number | undefined }
  ): {
    readonly state: GameState;
    readonly allowed: boolean;
    readonly blockedReason?: string | undefined;
  };

  /**
   * Optional ruleset-specific extension hook for Tier 1 `executeInformationQuery`
   * (e.g., D&D 3.5e monster lore knowledge tracking and creature trait disclosure).
   */
  onInformationQuery?(
    state: GameState,
    actorId: EntityId,
    request: {
      readonly sourceId: string;
      readonly queryKind: InformationQueryKind;
      readonly rangeFt?: number | undefined;
      readonly targetEntityId?: EntityId | undefined;
      readonly targetPos?: { readonly x: number; readonly y: number; readonly z?: number | undefined } | undefined;
      readonly maxItems?: number | undefined;
      readonly revealTargetLore?: boolean | undefined;
    }
  ): {
    readonly state: GameState;
    readonly findings: ReadonlyArray<InformationQueryFinding>;
  };

  /**
   * Optional hook invoked by `executeInformationQuery` after findings are assembled and before
   * memory recording / `InformationQueried` event emission, allowing ruleset countermeasures
   * (e.g. *False Vision*, *Screen*, *Magic Aura*, *Nondetection*, *Mind Blank*) to redact or substitute findings.
   */
  interceptInformationQuery?(
    state: GameState,
    actorId: EntityId,
    request: {
      readonly sourceId: string;
      readonly queryKind: InformationQueryKind;
      readonly rangeFt?: number | undefined;
      readonly targetEntityId?: EntityId | undefined;
      readonly targetPos?: { readonly x: number; readonly y: number; readonly z?: number | undefined } | undefined;
      readonly maxItems?: number | undefined;
      readonly revealTargetLore?: boolean | undefined;
    },
    findings: ReadonlyArray<InformationQueryFinding>
  ): {
    readonly state: GameState;
    readonly findings: ReadonlyArray<InformationQueryFinding>;
  };
}

/** Optional Cartridge-supplied Zod schemas overlaid by the Campaign Editor & Reference Indexer (`M226`). */
export interface RulesetEditorSchemas {
  /** Schema substituted for `/entities/<id>/rulesetData` (typically optional fields + `.passthrough()`). */
  readonly entity?: z.ZodTypeAny | undefined;
  /** Schema substituted for `/items/<id>` (extending `ItemDefinitionSchema` with Cartridge item stats). */
  readonly item?: z.ZodTypeAny | undefined;
  /** Schema substituted for `/rules/rulesetOptions`. */
  readonly rulesetOptions?: z.ZodTypeAny | undefined;
}

/** Optional Cartridge-supplied starter seed consumed by `createBlankSlateCampaign()` (`M226`). */
export interface RulesetBlankSlateSeed {
  readonly defaultCampaignId: string;
  readonly defaultCampaignName: string;
  readonly defaultDescription: string;
  readonly playerOverrides: Partial<EntityTemplate>;
  readonly starterEntities: Readonly<Record<string, EntityTemplate>>;
  readonly starterSpawnWeights: Readonly<Record<string, number>>;
  readonly friendlyFirePolicy?: FriendlyFirePolicy | undefined;
  readonly rulesetOptions?: Readonly<Record<string, unknown>> | undefined;
}

/** Input payload passed to `RulesetContract.resolveActorControlContest` (`M219`). */
export interface ActorControlContestRequest {
  readonly controllerId: EntityId;
  readonly targetEntityId: EntityId;
  readonly sourceName: string;
  readonly effectId: string;
  readonly linkKind: 'summon' | 'companion' | 'controlled_target';
  readonly controlDifficulty?: number | undefined;
}

/** Outcome returned by `RulesetContract.resolveActorControlContest` (`M219`). */
export interface ActorControlContestResult {
  readonly controlled: boolean;
  readonly durationTurns?: number | undefined;
  readonly reason?: string | undefined;
}

/** Cartridge-resolved biological reproduction parameters (`RulesetContract.resolveReproductionParams`). */
export interface RulesetReproductionParams {
  readonly fertilityA: number;
  readonly virilityA: number;
  readonly fertilityB: number;
  readonly virilityB: number;
  readonly speciesKeyA: string;
  readonly speciesKeyB: string;
  readonly tagsA?: ReadonlyArray<string> | undefined;
  readonly tagsB?: ReadonlyArray<string> | undefined;
  readonly gestationDaysMultiplier?: number | undefined;
  readonly blockedReason?: string | undefined;
}

/** Context passed to `RulesetContract.onOffspringSynthesized` when a live birth or egg hatch spawns a newborn actor. */
export interface OffspringSynthesisContext {
  readonly parentEntityIds: ReadonlyArray<EntityId>;
  readonly outcome: GestationOutcomeSnapshot;
}

/** Outcome returned by `RulesetContract.resolveTamingCheck` (`'wild_empathy' | 'rear_wild'`). */
export interface RulesetTamingCheckOutcome {
  readonly state: GameState;
  readonly allowed?: boolean | undefined;
  readonly blockedReason?: string | undefined;
  readonly success: boolean;
  readonly roll: number;
  readonly modifier: number;
  readonly total: number;
  readonly dc: number;
  readonly bondDelta: number;
  readonly domesticated?: boolean | undefined;
  readonly message: string;
}

/** Normalized deed payload passed from Tier 1 `evaluateWitnessedDeed` to Tier 2 Cartridge religion/invariant hooks. */
export interface DeedEvaluationPayload {
  readonly actorId: EntityId;
  readonly targetEntityId?: EntityId | undefined;
  readonly targetFactionId?: string | undefined;
  readonly deedTags: ReadonlyArray<string>;
  readonly effectTags?: ReadonlyArray<string> | undefined;
  readonly targetTags?: ReadonlyArray<string> | undefined;
  readonly severity: number;
  readonly polarity: 'negative' | 'positive' | 'neutral';
  readonly isKill?: boolean | undefined;
}

/** Religious favor/taboo consequence returned by `RulesetContract.evaluateDeedAgainstReligion?`. */
export interface RulesetReligionDeedOutcome {
  readonly favorDelta: number;
  readonly violatedTabooId?: string | undefined;
  readonly penanceAdded?: number | undefined;
  readonly whisperText?: string | undefined;
}

/** Vow/oath invariant breach returned by `RulesetContract.evaluateDeedAgainstInvariants?`. */
export interface RulesetInvariantDeedBreach {
  readonly trackId: string;
  readonly reason: string;
}

/** Result of evaluating Cartridge interpersonal eligibility (`RulesetContract.evaluateInterpersonalEligibility`). */
export interface InterpersonalEligibilityResult {
  readonly allowed: boolean;
  readonly reason?: string | undefined;
}

/** Detected bond exclusivity breach returned by `RulesetContract.evaluateBondExclusivityBreach` (`§Q.2`). */
export interface BondExclusivityBreach {
  readonly aggrievedPartnerId: EntityId;
  readonly actorWhoBreachedId: EntityId;
  readonly thirdPartyId: EntityId;
  readonly bondKind: string;
  readonly dimension: 'emotional' | 'physical';
  readonly allowedScope: string;
  readonly breachModifierId: string;
  readonly breachModifierLabel: string;
  readonly breachOpinionValue: number;
  readonly breachAxisDeltas: Readonly<Record<string, number>>;
  readonly witnessAddsPersonalGrudge: boolean;
}

/** Optional Cartridge overrides molding personal grudge penalties, forgiveness thresholds, and attitude step-downs. */
export interface GrudgePolicyResult {
  readonly opinionPenalty?: number | undefined;
  readonly forgivenessThreshold?: number | undefined;
  readonly attitudeStepMap?: Readonly<Partial<Record<AttitudeTier, AttitudeTier>>> | undefined;
}

/** Result of evaluating language comprehension between a listener and speaker/text source. */
export interface LanguageComprehensionResult {
  readonly understood: boolean;
  readonly canSpeakBack: boolean;
  readonly activeLanguageId: string;
  readonly comprehendedViaMagic?: boolean | undefined;
  readonly comprehensionReason?: string | undefined;
}

/** Result of resolving a ruleset-driven shove/knockback action. */
export interface ShoveResolutionResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly pushedSquares?: number | undefined;
}

/** Result returned by `RulesetContract.resolveStatusProgressionStage`. */
export interface StatusProgressionTickResult {
  readonly state: GameState;
  readonly outcome: 'continue' | 'resolved_cured' | 'resisted_stay';
  readonly nextProgressionState?: ActiveStatusEffect['progressionState'] | undefined;
  readonly additionalDurationTurns?: number | undefined;
  readonly interruptReason?: string | undefined;
}

/** Context passed to `RulesetContract.tryPurgeStatusEffect`. */
export interface StatusPurgeAttemptContext {
  readonly requiredTag: string;
  readonly casterLevel?: number | undefined;
  readonly purgeKind: 'magic_cure' | 'curse_unlock' | 'neutralize' | 'treatment';
  readonly bypassLocks?: boolean | undefined;
  readonly extraTags?: ReadonlyArray<string> | undefined;
}

/** Result returned by `RulesetContract.tryPurgeStatusEffect`. */
export interface StatusPurgeAttemptResult {
  readonly state: GameState;
  readonly handled: boolean;
  readonly cured: boolean;
  readonly updatedEffect?: ActiveStatusEffect | undefined;
  readonly message?: string | undefined;
}

/**
 * Polarity-aware display DTO projected by a ruleset for HUD Vitals, Inspect, and Character Sheet badges.
 */
export interface ActiveEffectDisplayDTO {
  readonly id: string;
  readonly label: string;
  readonly polarity: StatusEffectPolarity;
  readonly durationTurns?: number | undefined;
  readonly isPermanent?: boolean | undefined;
  readonly isAura?: boolean | undefined;
  readonly summary?: string | undefined;
  readonly sourceLabel?: string | undefined;
  readonly color?: string | undefined;
  readonly stageLabel?: string | undefined;
  readonly nextCheckInTurns?: number | undefined;
  readonly lockLabel?: string | undefined;
}

/** Context passed to `RulesetContract.evaluateTradePriceModifier`. */
export interface TradePriceModifierContext {
  readonly shopEntityId: EntityId;
  readonly buyerEntityId: EntityId;
  readonly isSellingToShop: boolean;
}

/** Price multiplier adjustments contributed by the active ruleset cartridge. */
export interface TradePriceModifierResult {
  readonly markupDelta: number;
  readonly sellMultiplierBonus?: number | undefined;
  readonly annotations?: ReadonlyArray<string> | undefined;
}

/** Declarative button descriptor for a ruleset-supported trade haggle verb in the Trade UI. */
export interface TradeSocialActionDescriptor {
  readonly verb: 'persuade' | 'appraise' | 'haggle' | 'intimidate';
  readonly skillId: string;
  readonly label: string;
}

/** Outcome of a ruleset-driven social skill attempt inside a trade session. */
export interface TradeSocialSkillResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly rollTotal: number;
  readonly dc: number;
  readonly message: string;
}

/** Outcome of a ruleset-driven `skill_check` consequence inside dialogue. */
export interface DialogueSkillCheckResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly rollTotal: number;
  readonly dc: number;
  readonly margin: number;
  readonly breakdown: string;
}

/** Input payload supplied to `RulesetContract.evaluateNpcFriendlyFireInfightingChance`. */
export interface NpcFriendlyFireInfightingContext {
  readonly attackerId: EntityId;
  readonly victimId: EntityId;
  readonly damageAmount: number;
  readonly damageRatio: number;
  readonly priorHitsFromAttacker: number;
}

/** Result of projecting a directed opinion score onto the 5-step Attitude ladder with optional magic floor. */
export interface AttitudeProjectionResult {
  readonly baseAttitude: AttitudeTier;
  readonly effectiveAttitude: AttitudeTier;
  readonly magicFloorApplied?: AttitudeTier | undefined;
  readonly magicFloorLabel?: string | undefined;
}

/** Cartridge-gated insight access flags controlling diegetic social visibility in tooltips (`§S.1 #11`). */
export interface SocialInsightAccessResult {
  readonly canSeeDisposition: boolean;
  readonly canSeeQuadrantImpression: boolean;
  readonly canSeeKeyMotives: boolean;
  readonly canSeePublicThirdPartyBonds: boolean;
  readonly discoveredThirdPartyTargetIds: ReadonlyArray<EntityId>;
}

/** Result of `RulesetContract.resolveActorDeathDisposition?` governing afterlife routing, corpse spawning, and archival. */
export interface ActorDeathDispositionResult {
  readonly disposition: ActorDeathDisposition;
  readonly afterlifeDestinationId?: string | undefined;
  readonly resurrectable: boolean;
  readonly spawnsCorpse: boolean;
  readonly shouldArchive?: boolean | undefined;
  readonly deathMessage?: string | undefined;
}

/** Per-actor settlement economy modifiers returned by `RulesetContract.resolveActorSettlementEconomyModifiers?`. */
export interface ActorSettlementEconomyModifiers {
  readonly settlementCategoryStepBonus?: number | undefined;
  readonly gpLimitMultiplier?: number | undefined;
  readonly gpLimitFlatBonusInBaseUnits?: number | undefined;
}

/** Single key-value diagnostic metric displayed in the Dev Console ruleset section (`M228`). */
export interface DebugDiagnosticsMetric {
  readonly label: string;
  readonly value: string;
}

/** Summary of one class spellbook projected by `getDebugActorDiagnostics?` (`M228`). */
export interface DebugDiagnosticsSpellbookSummary {
  readonly classId: string;
  readonly casterLevel: number;
  readonly slotsSummary: ReadonlyArray<string>;
  readonly preparedCount: number;
  readonly knownCount: number;
}

/** Single modifier provenance entry projected for the Dev Console Inspector (`M228`). */
export interface DebugDiagnosticsProvenanceEntry {
  readonly targetStat: string;
  readonly bonusType: string;
  readonly value: number;
  readonly sourcePath: string;
}

/** Grouped modifier provenance bucket keyed by root source prefix (`M228`). */
export interface DebugDiagnosticsProvenanceGroup {
  readonly groupKey: string;
  readonly entries: ReadonlyArray<DebugDiagnosticsProvenanceEntry>;
}

/** Pure JSON-serializable ruleset actor diagnostics DTO returned to the Console Dev Console (`M228`). */
export interface DebugActorDiagnosticsDTO {
  readonly rulesetLabel: string;
  readonly headerSummary: string;
  readonly derivedStats: ReadonlyArray<DebugDiagnosticsMetric>;
  readonly spellbooks?: ReadonlyArray<DebugDiagnosticsSpellbookSummary> | undefined;
  readonly provenanceGroups: ReadonlyArray<DebugDiagnosticsProvenanceGroup>;
  readonly activeRules: ReadonlyArray<string>;
  readonly selfTags: ReadonlyArray<string>;
}
