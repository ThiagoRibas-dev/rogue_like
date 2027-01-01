import type { MovementModes } from '../../../types/components.types.ts';
import type {
  AbilityId,
  AbilityScoresRecord,
  ACBreakdownDTO,
  CreatureSizeCategory,
  DnD35AbilityResolution,
  DnD35SaveResolution,
  HitDieTrack,
  SaveType,
  SensoryProfile,
  StatModifier,
  StatResolutionBreakdown
} from './stats.types.ts';

import type {
  DnD35ConditionId,
  DnD35DamageType,
  NaturalWeaponDescriptor,
  OnHitRiderDescriptor
} from './system/base_system.types.ts';

// Re-export all stats, modifier, and shared combat descriptor types
export * from './stats.types.ts';
export type { DnD35ConditionId, DnD35DamageType, NaturalWeaponDescriptor, OnHitRiderDescriptor };

/** Complete resolved state of an actor across the 4-Stage Sub-Stat DAG. */
export interface DnD35ResolvedActorStats {
  readonly effectiveSize: CreatureSizeCategory;
  readonly sizeRankIndex: number;
  readonly sizeWinningSourcePath: string;
  readonly effectiveAbilities: AbilityScoresRecord;
  readonly effectiveAbilityModifiers: Readonly<Record<AbilityId, number>>;
  readonly abilityBreakdowns?: Readonly<Record<AbilityId, DnD35AbilityResolution>> | undefined;
  readonly naturalArmorBreakdown: StatResolutionBreakdown;
  readonly wornArmorBreakdown: StatResolutionBreakdown;
  readonly wornShieldBreakdown: StatResolutionBreakdown;
  readonly acBreakdown: ACBreakdownDTO;
  readonly acResolution: StatResolutionBreakdown;
  readonly touchAcResolution: StatResolutionBreakdown;
  readonly flatFootedAcResolution: StatResolutionBreakdown;
  readonly attackBonus: number;
  readonly effectiveBab?: number | undefined;
  readonly damageBonus: number;
  readonly maxHp: number;
  readonly deathHpThreshold?: number | undefined;
  readonly saves: Readonly<Record<SaveType, number>>;
  readonly saveBreakdowns?: Readonly<Record<SaveType, DnD35SaveResolution>> | undefined;
  readonly speed: number;
  readonly derivedMovementSpeedsFt?:
    Readonly<Partial<Record<'land' | 'fly' | 'swim' | 'climb' | 'burrow', number>>> | undefined;
  readonly fortificationPercent?: number | undefined;
  readonly concealmentMissChancePercent?: number | undefined;
  readonly magicalConcealmentPercent?: number | undefined;
  readonly naturalConcealmentPercent?: number | undefined;
  readonly nonVisualMissChancePercent?: number | undefined;
  readonly outgoingMissChancePercent?: number | undefined;
  readonly flankingBonus?: number | undefined;
  readonly initiativeBonus?: number | undefined;
  readonly initiative?: number | undefined;
  readonly energyResistances?: Readonly<Record<string, number>> | undefined;
}

/** Canonical Prestige Class advancement subsystem slot keys across all D&D 3.5e subsystems. */
export type PrestigeAdvancementSlotKey =
  | 'arcane'
  | 'divine'
  | 'any_spellcasting'
  | 'martial_initiator'
  | 'psionics'
  | 'shadow_magic'
  | 'pact_binding'
  | 'truenaming'
  | 'incarnum';

/**
 * Chronological ledger entry for a single Character Level (1..20) on an actor.
 * Enables exact multiclass interleaving, retroactive CON HP recalculation, and O(1) permanent level drain rollback.
 */
export interface DnD35CharacterLevelRecord {
  readonly characterLevel: number;
  readonly classId: string;
  readonly classLevel: number;
  readonly entryKind?: 'class' | 'racial_hd' | undefined;
  readonly ageCategoryId?: string | undefined;
  readonly hpRolled: number;
  readonly abilityScoreIncrease?: AbilityId | undefined;
  readonly addedSkillRanks: Readonly<Record<string, number>>;
  readonly selectedSkillTricks?: ReadonlyArray<string> | undefined;
  readonly selectedFeats: ReadonlyArray<string>;
  readonly selectedAcfs: ReadonlyArray<string>;
  readonly learnedSpells: ReadonlyArray<string>;
  readonly advancedPrestigeTargets?: Readonly<Partial<Record<PrestigeAdvancementSlotKey, string>>> | undefined;
  readonly learnedSpellsByClass?: Readonly<Record<string, ReadonlyArray<string>>> | undefined;
  readonly combatStyle?: 'archery' | 'two_weapon' | undefined;
  readonly favoredEnemyAdded?: string | undefined;
  readonly favoredEnemyBoosted?: string | undefined;
  readonly rogueSpecialAbility?: string | undefined;
  readonly classFeatureSelections?: ReadonlyArray<string> | undefined;
  readonly classFeatureChoiceValues?: Readonly<Record<string, string>> | undefined;
  readonly deityId?: string | undefined;
  readonly deityOfferedDomains?: ReadonlyArray<string> | undefined;
  readonly deityFavoredWeaponId?: string | undefined;
  readonly familiarId?: string | undefined;
  readonly animalCompanionId?: string | undefined;
  readonly addedDomains?: ReadonlyArray<string> | undefined;
  readonly domainGrantSources?: Readonly<Record<string, string>> | undefined;
  readonly favoredEnemyGrantSources?: Readonly<Record<string, string>> | undefined;
  readonly tradedDomainPowers?: ReadonlyArray<string> | undefined;
  readonly tradedDomainsForDevotion?:
    ReadonlyArray<{ readonly domainId: string; readonly devotionFeatId: string }> | undefined;
  readonly selectedManeuvers?: ReadonlyArray<string> | undefined;
  readonly selectedStances?: ReadonlyArray<string> | undefined;
  readonly readiedManeuvers?: ReadonlyArray<string> | undefined;
  readonly swappedManeuver?: { readonly removeId: string; readonly addId: string } | undefined;
  readonly featManeuverClassBindings?: Readonly<Record<string, string>> | undefined;
  readonly sacrificedSpellSlotsByClass?: Readonly<Record<string, Readonly<Record<string, number>>>> | undefined;
  readonly bonusSpellSlotsByClass?: Readonly<Record<string, Readonly<Record<string, number>>>> | undefined;
  readonly selectedPsionicPowers?: ReadonlyArray<string> | undefined;
  readonly selectedPsionicPowersByClass?: Readonly<Record<string, ReadonlyArray<string>>> | undefined;
  readonly selectedMantles?: ReadonlyArray<string> | undefined;
}

/** Kind of spell slot available in D&D 3.5e Grimoires. */
export type DnD35SpellSlotKind = 'general' | 'domain' | 'specialist';

/** Structured prepared spell slot entry for a specific spell level. */
export interface DnD35PreparedSlotEntry {
  readonly slotId: string;
  readonly spellLevel: number;
  readonly slotKind: DnD35SpellSlotKind;
  readonly preparedSpellId?: string | undefined;
  readonly expended: boolean;
  readonly remainingCasts?: number | undefined;
  readonly castTimestampTurn?: number | undefined;
}

/** Per-class isolated spellbook / spellcasting state for multiclass casters. */
export interface DnD35ClassSpellbookState {
  readonly classId: string;
  readonly castingMode: 'prepared' | 'spontaneous' | 'innate';
  readonly castingTradition: 'arcane' | 'divine';
  readonly spellAcquisitionMode:
    'spellbook_scribed' | 'spontaneous_known' | 'prayerbook_full_list' | 'spontaneous_full_list';
  readonly governingAbility: AbilityId;
  readonly saveDcAbility?: AbilityId | undefined;
  readonly bonusSlotsAbility?: AbilityId | undefined;
  readonly effectiveCasterLevel: number;
  readonly maxCastableSpellLevel: number;
  readonly knownSpellIds: ReadonlyArray<string>;
  readonly preparedSpellIds: ReadonlyArray<string>;
  readonly spellsPerDay: Readonly<Record<string, number>>;
  readonly expandedSpellLevels?: Readonly<Record<string, number>> | undefined;
  readonly domainSpellSlots?: Readonly<Record<string, number>> | undefined;
  readonly sacrificedSlotsByLevel?: Readonly<Record<string, number>> | undefined;
  readonly bonusSlotsByLevel?: Readonly<Record<string, number>> | undefined;
  readonly preparedSlots?: ReadonlyArray<DnD35PreparedSlotEntry> | undefined;
  readonly spontaneousSlotsUsedByLevel?: Readonly<Record<string, number>> | undefined;
  readonly spontaneousCastTimestampsByLevel?: Readonly<Record<string, ReadonlyArray<number>>> | undefined;
}

/** 6-second round 5-tier action economy and AoO budget state. */
export interface DnD35ActionBudget {
  readonly standardRemaining: number;
  readonly moveRemaining: number;
  readonly movementRemainingFt: number;
  readonly swiftRemaining: number;
  readonly immediateUsedOffTurn: boolean;
  readonly fiveFootStepAvailable: boolean;
  readonly fiveFootStepsTakenThisRound?: number | undefined;
  readonly canMoveFurtherThisRound: boolean;
  readonly distanceMovedThisRoundFt: number;
  readonly diagonalsMovedThisRound?: number | undefined;
  readonly aooRemaining: number;
  readonly aooMax: number;
  readonly unlimitedAoO?: boolean | undefined;
  readonly isFlatFooted: boolean;
  readonly hasCombatReflexes: boolean;
  readonly reactorsThisOpportunity: ReadonlyArray<number>;
  readonly movementAoOReactorsThisRound: ReadonlyArray<number>;
  readonly hasActedThisRound?: boolean | undefined;
  readonly rtwpMoveEnergySpentThisRound?: number | undefined;
  readonly quickDrawContainerUsedThisRound?: boolean | undefined;
  readonly actionPointSpentThisRound?: boolean | undefined;
  readonly droppedFoeThisTurn?: boolean | undefined;
  readonly foesDroppedThisTurnCount?: number | undefined;
  readonly lastDroppedFoeEntityId?: number | undefined;
  readonly freeStepsTakenFt?: number | undefined;
}

/** Damage Reduction rule (`DR X / bypassTag` or `-` unbypassable). */
export interface DamageReductionRule {
  readonly amount: number;
  readonly bypassTags: ReadonlyArray<string>;
  readonly requireAllTags?: boolean | undefined;
}

/** Vitality state tracking lethal HP, nonlethal damage, and `-1..-9 / -10` status. */
export type VitalityStatus = 'healthy' | 'staggered' | 'disabled' | 'dying' | 'stable' | 'dead';

/** Capability classification governing Antimagic, SR, AoO, and Concentration rules. */
export type CapabilityClassification = 'spell' | 'ex' | 'sp' | 'su';

/** The nine canonical D&D 3.5e alignment codes. */
export type DnD35Alignment = 'LG' | 'NG' | 'CG' | 'LN' | 'N' | 'CN' | 'LE' | 'NE' | 'CE';

/** The eight canonical D&D 3.5e arcane schools plus universal. */
export type DnD35SpellSchool =
  | 'abjuration'
  | 'conjuration'
  | 'divination'
  | 'enchantment'
  | 'evocation'
  | 'illusion'
  | 'necromancy'
  | 'transmutation'
  | 'universal';

/** Serializable D&D 3.5e entity payload stored inside `RulesetDataComponent.payload`. */
/** Timed or conditional Damage Reduction entry attached to an entity via `sourcePath`. */
export interface TemporaryDamageReductionEntry {
  readonly sourcePath: string;
  readonly amount: number;
  readonly bypassTags: ReadonlyArray<string>;
  readonly requireAllTags?: boolean | undefined;
  readonly remainingAbsorb?: number | undefined;
}

export interface DnD35EntityData {
  readonly archetypeId: string;
  readonly sizeCategory: CreatureSizeCategory;
  readonly abilityScores: AbilityScoresRecord;
  readonly tracks: ReadonlyArray<HitDieTrack>;
  readonly weaponDice: string;
  readonly weaponDamageType: DnD35DamageType;
  readonly weaponCritThreatMin: number;
  readonly weaponCritMultiplier: number;
  readonly weaponBypassTags: ReadonlyArray<string>;
  readonly armorBonus: number;
  readonly shieldBonus: number;
  readonly naturalArmorBonus: number;
  readonly damageReduction?: DamageReductionRule | undefined;
  readonly temporaryDamageReductions?: ReadonlyArray<TemporaryDamageReductionEntry> | undefined;
  readonly energyResistance: Readonly<Record<string, number>>;
  readonly immunities: ReadonlyArray<string>;
  readonly vulnerabilities: ReadonlyArray<string>;
  readonly incomingDamageMultipliers?:
    | ReadonlyArray<{
        readonly effectTagsAny: ReadonlyArray<string>;
        readonly effectTagsAll?: ReadonlyArray<string> | undefined;
        readonly effectTagsNone?: ReadonlyArray<string> | undefined;
        readonly selfTagsAll?: ReadonlyArray<string> | undefined;
        readonly multiplier: number;
        readonly zeroOnSuccessfulRefHalf?: boolean | undefined;
      }>
    | undefined;
  readonly nonlethalDamage: number;
  readonly tempHp: number;
  readonly isStable: boolean;
  readonly consciousWhileStableNegativeHp?: boolean | undefined;
  readonly conditions: ReadonlyArray<DnD35ConditionId>;
  readonly feats: ReadonlyArray<string>;
  readonly skillRanks: Readonly<Record<string, number>>;
  readonly learnedSkillTricks?: ReadonlyArray<string> | undefined;
  readonly knownManeuvers?: ReadonlyArray<string> | undefined;
  readonly knownStances?: ReadonlyArray<string> | undefined;
  readonly readiedManeuvers?: ReadonlyArray<string> | undefined;
  readonly knownManeuversByClass?: Readonly<Record<string, ReadonlyArray<string>>> | undefined;
  readonly readiedManeuversByClass?: Readonly<Record<string, ReadonlyArray<string>>> | undefined;
  readonly featManeuverClassBindings?: Readonly<Record<string, string>> | undefined;
  readonly shapedSoulmelds?: ReadonlyArray<string> | undefined;
  readonly boundSoulmelds?: Readonly<Record<string, string>> | undefined;
  readonly grantedClassSkills?: ReadonlyArray<string> | undefined;
  readonly creatureType?: string | undefined;
  readonly subtypes?: ReadonlyArray<string> | undefined;
  readonly languages?: ReadonlyArray<string> | undefined;
  readonly levelAdjustment?: number | undefined;
  readonly spellResistance?: number | undefined;
  readonly powerResistance?: number | undefined;
  readonly spellLikeAbilities?: ReadonlyArray<DnD35ActorSpellLikeAbilityEntry> | undefined;
  /** Temporary castable SLAs granted by spells like *Imbue with Spell Ability*, revocable by `sourcePath`. */
  readonly temporaryGrantedSlas?: ReadonlyArray<DnD35TemporaryGrantedSlaEntry> | undefined;
  readonly metaSlaUsesRemainingByKey?: Readonly<Record<string, number>> | undefined;
  readonly metaSlaLastRefreshedDay?: number | undefined;
  readonly psiLikeAbilities?: ReadonlyArray<DnD35ActorPsiLikeAbilityEntry> | undefined;
  readonly knownPsionicPowersByClass?: Readonly<Record<string, ReadonlyArray<string>>> | undefined;
  readonly eruditeManifestedUniquePowerIdsToday?: ReadonlyArray<string> | undefined;
  readonly senses?: SensoryProfile | undefined;
  readonly movementModes?: MovementModes | undefined;
  readonly naturalWeapons?: ReadonlyArray<NaturalWeaponDescriptor> | undefined;
  readonly hasPounce?: boolean | undefined;
  readonly singleActionsOnly?: boolean | undefined;
  readonly statModifiers?: ReadonlyArray<StatModifier> | undefined;
  readonly anatomyBodyPlan?: 'humanoid_biped' | 'quadruped' | 'marilith_6arm' | 'avian' | 'serpentine' | undefined;
  readonly raceId?: string | undefined;
  readonly appliedTemplateIds?: ReadonlyArray<string> | undefined;
  readonly alignment?: DnD35Alignment | undefined;
  readonly favoredClass?: string | undefined;
  readonly selectedAcfs?: ReadonlyArray<string> | undefined;
  readonly domains?: ReadonlyArray<string> | undefined;
  readonly baseDomains?: ReadonlyArray<string> | undefined;
  /** Active Complete Psionic mantle IDs selected by an Ardent or Divine Mind. */
  readonly mantles?: ReadonlyArray<string> | undefined;
  readonly domainGrantSources?: Readonly<Record<string, string>> | undefined;
  readonly favoredEnemyGrantSources?: Readonly<Record<string, string>> | undefined;
  readonly tradedDomainPowers?: ReadonlyArray<string> | undefined;
  readonly tradedDomainsForDevotion?:
    ReadonlyArray<{ readonly domainId: string; readonly devotionFeatId: string }> | undefined;
  readonly spontaneousDomainId?: string | undefined;
  readonly arcaneSchool?: DnD35SpellSchool | undefined;
  readonly prohibitedSchools?: ReadonlyArray<DnD35SpellSchool> | undefined;
  readonly favoredEnemies?: ReadonlyArray<{ readonly creatureType: string; readonly bonus: number }> | undefined;
  readonly combatStyle?: 'archery' | 'two_weapon' | undefined;
  readonly knownSpells?: ReadonlyArray<string> | undefined;
  readonly preparedSpells?: ReadonlyArray<string> | undefined;
  readonly spellbooksByClass?: Readonly<Record<string, DnD35ClassSpellbookState>> | undefined;
  readonly scalingPools?: Readonly<Record<string, number>> | undefined;
  readonly activeClassFeatures?: ReadonlyArray<string> | undefined;
  readonly classFeatureChoiceValues?: Readonly<Record<string, string>> | undefined;
  readonly spentLiteracySkillPoints?: boolean | undefined;
  readonly enforceMulticlassXpPenalty?: boolean | undefined;
  readonly levelHistory?: ReadonlyArray<DnD35CharacterLevelRecord> | undefined;
  readonly negativeLevels?: number | undefined;
  readonly negativeLevelGraceUntilTurn?: number | undefined;
  readonly designatedLeaderEntityId?: number | undefined;
  readonly suppressedBundleIds?: ReadonlyArray<string> | undefined;
  readonly deityId?: string | undefined;
  readonly deityOfferedDomains?: ReadonlyArray<string> | undefined;
  readonly deityFavoredWeaponId?: string | undefined;
  readonly familiarId?: string | undefined;
  readonly animalCompanionId?: string | undefined;
  readonly companions?: ReadonlyArray<DnD35CompanionEntry> | undefined;
  readonly rogueSpecialAbilities?: ReadonlyArray<string> | undefined;
  readonly footprint?: { readonly width: number; readonly height: number } | undefined;
  readonly footprintsBySize?:
    Readonly<Record<string, { readonly width: number; readonly height: number } | undefined>> | undefined;
  readonly isCompletelyFillingSpace?: boolean | undefined;
  readonly actionBudget?: DnD35ActionBudget | undefined;
  readonly flankingRelations?: DnD35FlankingRelations | undefined;
  /** Light Blindness acclimation state (`'blinded'` on abrupt entry, `'acclimated'` on turn start). */
  readonly lightExposure?: 'blinded' | 'acclimated' | undefined;
  /** Consecutive harsh environmental cold/heat exposure state (DMG p. 302–303 DC escalation). */
  readonly environmentalExposure?:
    | {
        readonly kind: 'cold' | 'heat';
        readonly checks: number;
      }
    | undefined;
  /** Effective Challenge Rating stored on creatures/NPCs for DMG Table 2-6 XP computation. */
  readonly cr?: number | undefined;
  /** Active physical restraint binding parameters when secured by manacles or ropes. */
  readonly restraintBinding?:
    | {
        readonly escapeArtistDc: number;
        readonly breakDc: number;
        readonly restraintItemId: string;
      }
    | undefined;
  /** Ordered ability priority list for VoP Exalted Ability Enhancement scaling (+2, +4/+2, +6/+4/+2, +8/+6/+4/+2). */
  readonly vowEnhancementAbilityOrder?: ReadonlyArray<AbilityId> | undefined;
  /** Pending Lliira's Blessing (or similar) next-round retry on a failed save vs enchantment/paralysis/hold. */
  readonly pendingSaveRetry?:
    | {
        readonly effectId: string;
        readonly dc: number;
        readonly saveType: 'fort' | 'ref' | 'will';
        readonly grantedByFeatId: string;
        readonly sourceEntityId?: number | undefined;
        readonly effectTags?: ReadonlyArray<string> | undefined;
      }
    | undefined;
  /** Absolute world turn threshold until which a per-source aura cannot re-affect this actor (e.g., 24h after Aura of Menace break/save). */
  readonly auraImmunityUntilTurnBySource?: Readonly<Record<string, number>> | undefined;
  /** Optional directional antimagic cone state (e.g., Beholder central eye facing & toggle). */
  readonly antimagicConeState?:
    | {
        readonly active: boolean;
        readonly dirX: number;
        readonly dirY: number;
      }
    | undefined;
  /** Optional target entity ID currently grappled with attached extraction tentacles (e.g., Mind Flayer). */
  readonly attachedTentacleTargetId?: number | undefined;
  /** Optional count of extraction tentacles currently attached to `attachedTentacleTargetId`. */
  readonly attachedTentacleCount?: number | undefined;
  /** Active True Dragon / Elemental progression tier ID (e.g., `'very_young'`, `'adult'`). */
  readonly ageCategoryId?: string | undefined;
  /** Explicit weapon/armor/shield proficiency semantic tags granted by inherited/acquired templates (e.g., Wyrm of War). */
  readonly grantedProficiencyTags?: ReadonlyArray<string> | undefined;
  /** Shared dragon breath weapon recharge cooldown remaining in combat rounds. */
  readonly breathCooldownRemainingRounds?: number | undefined;
  /** Declarative meta-breath feat IDs currently armed for the next breath weapon use (e.g. `['entangling_exhalation']`). */
  readonly activeMetaBreathFeatIds?: ReadonlyArray<string> | undefined;
  /** Ephemeral melee weapon materialized by abilities such as Purple Dragon Energy Blade. */
  readonly ephemeralWeapon?:
    | {
        readonly sourceId: string;
        readonly name: string;
        readonly damageDice: string;
        readonly damageTypes: ReadonlyArray<string>;
        readonly isTouchAttack: boolean;
        readonly addStrToDamage: boolean;
        readonly useIterativeBab: boolean;
        readonly maxAttacks: number;
        readonly excludesNaturalWeaponIds: ReadonlyArray<string>;
        readonly expiresOnTurn: number;
      }
    | undefined;
  /** Designated opponent EntityIds for conditional Dodge AC and feat riders (`M220`). */
  readonly designatedOpponentIds?: ReadonlyArray<number> | undefined;
  /** Cumulative hit counts per target EntityId during the current encounter (`M220`). */
  readonly encounterHitCountsByTarget?: Readonly<Record<string, number>> | undefined;
  /** Active spell concentration state tracked while maintaining a Concentration-duration spell (`B3.3`). */
  readonly activeConcentration?: DnD35ActiveConcentrationState | undefined;
  /** World turn until which Spell Resistance has been voluntarily lowered to 0 (`B3.9`). */
  readonly srSuppressedUntilTurn?: number | undefined;
  /** Area ID designated as this caster's Sanctum for Sanctum Spell (`B3.6`). */
  readonly sanctumAreaId?: string | undefined;
  /** Active planar phase state (`'ethereal'`, `'blinking'`, `'astral'`, `'dream'`, `'demiplane'`) (`B3.15`, `Gap 26`). */
  readonly planarPhase?: 'material' | 'ethereal' | 'blinking' | 'astral' | 'dream' | 'demiplane' | undefined;
  /** World turn on which the non-material `planarPhase` automatically expires (`B3.15`). */
  readonly planarPhaseExpiresTurn?: number | undefined;
  /** Return anchor & silver-cord record created during Astral / Dream / Demiplane projection (`Gap 26`). */
  readonly planarCordAnchor?:
    | {
        readonly phase: 'astral' | 'dream' | 'ethereal' | 'demiplane';
        readonly originPos: { readonly x: number; readonly y: number; readonly z?: number | undefined };
      }
    | undefined;
  /** Count of lethal/death saving throws attempted while maintaining a stance with `maxAttemptsBeforeEndStance`. */
  readonly stanceLethalSaveAttempts?: Readonly<Record<string, number>> | undefined;
  /** O(1) turn-stamped gestation tracker (e.g. *Astral Seed* 10 days, *Genesis* 1-week casting, `Gap 26`). */
  readonly pendingPlanarGestation?:
    | {
        readonly transitId: string;
        readonly plane: 'demiplane' | 'astral_seed';
        readonly completesAtTurn: number;
        readonly label: string;
      }
    | undefined;
  /** Pending Repeat Spell delayed echoes scheduled to fire on a future caster turn start (`B3.4`). */
  readonly pendingSpellEchoes?: ReadonlyArray<DnD35PendingSpellEcho> | undefined;
  /** Caster Level of the most recently cast spell for Residual Magic carryover (`B3.10`). */
  readonly lastCastSpellCl?: number | undefined;
  /** Spell ID of the most recently cast spell for Residual Magic carryover (`B3.10`). */
  readonly lastCastSpellId?: string | undefined;
  /** World turn of the most recently cast spell (`B3.10`). */
  readonly lastCastSpellTurn?: number | undefined;
  /** Touch spell imbued into a melee weapon via Smiting Spell (`B3.6`). */
  readonly imbuedTouchSpell?: DnD35ImbuedTouchSpell | undefined;
  /** World turn on which combat started for temporal first-round tag evaluation (`B3.7`). */
  readonly combatStartedTurn?: number | undefined;
  /** Generic class feature selections chosen on level-up (e.g. Rogue special abilities, Gap 2). */
  readonly classFeatureSelections?: ReadonlyArray<string> | undefined;
  /** Cross-round setup/payoff state ledger for feat-authored Tactical Option Sets (`Gap 3`). */
  readonly tacticalStateLedger?:
    | Readonly<
        Record<
          string,
          {
            readonly optionId: string;
            readonly stacks: number;
            readonly targetEntityId?: number | undefined;
            readonly recordedTurn: number;
            readonly expiresAtTurn: number;
            readonly metadata?: Readonly<Record<string, number | string>> | undefined;
          }
        >
      >
    | undefined;
  /** Dual-axis Heroes of Horror Taint state (Corruption & Depravity scores + symptoms, Gap 10). */
  readonly taint?: DnD35ActorTaintState | undefined;
  /** Active Soulknife Mind Blade / manifested weapon state persisting across combat turns (Gap 11). */
  readonly manifestedWeapon?: DnD35ActiveManifestedWeaponState | undefined;
  /** Per-power explicit PLA augmentation PP selection overriding XPH default auto-augment (`Gap 17`). */
  readonly plaSelectedAugmentPpByPowerId?: Readonly<Record<string, number>> | undefined;
  /** Armed psionic focus rider feat IDs queued for the actor's next weapon strike or charge (`Gap 16`). */
  readonly armedPsionicFocusRiderFeatIds?: ReadonlyArray<string> | undefined;
  /** Affiliation scores keyed by organization ID (e.g. `{ thoon: 6 }`) evaluated by `min_affiliation` (`Gap 23`). */
  readonly affiliations?: Readonly<Record<string, number>> | undefined;
  /** Custom detectable substance potency scores keyed by substance ID (e.g. `{ quintessence: 4 }`, `Gap 23`). */
  readonly substancePotencies?: Readonly<Record<string, number>> | undefined;
  /** Soulmeld IDs shaped mid-play via Rapid Meldshaping; blocked from chakra binding until 8h rest (Gap 12). */
  readonly rapidShapedSoulmeldIds?: ReadonlyArray<string> | undefined;
  /** Spellthief / Psithief stolen spells, powers, effects, and energy resistances (Gap 13). */
  readonly stolenArcana?: ReadonlyArray<DnD35StolenArcanaEntry> | undefined;
  /** Active performed ritual bonds & partner-death vengeance triggers (Gap 14). */
  readonly activeRitualBonds?: ReadonlyArray<DnD35ActiveRitualBond> | undefined;
  /** Cumulative XP spent for spells/psionics/rituals/crafting and restorable reserve (Gaps 14, 24). */
  readonly xpExpenditureSummary?: DnD35XpExpenditureSummary | undefined;
  /** Active bound vestiges with 24h duration, pact result, Suppress Sign toggle, and ability cooldowns (Gap 28). */
  readonly boundVestiges?: ReadonlyArray<DnD35BoundVestigeState> | undefined;
  /** Known Shadowcaster fundamentals and mysteries per class ID; duplicates grant extra daily uses (Gap 29). */
  readonly knownShadowMysteriesByClass?: Readonly<Record<string, ReadonlyArray<string>>> | undefined;
  /** Known Truenamer utterances per class ID (Gap 30). */
  readonly knownTruenameUtterancesByClass?: Readonly<Record<string, ReadonlyArray<string>>> | undefined;
  /** Entity IDs whose personal truenames are known by this actor (+4 Truespeak check bonus, Gap 30). */
  readonly knownPersonalTruenameEntityIds?: ReadonlyArray<number> | undefined;
  /** Prior successful Truename utterance count today per utteranceId (Law of Resistance +2 DC each, Gap 30). */
  readonly lawOfResistanceCountByUtteranceId?: Readonly<Record<string, number>> | undefined;
  /** Active multi-week Craft (poisonmaking) projects keyed by canonical `poisonId` (`M233`). */
  readonly poisonmakingProjects?: Readonly<Record<string, DnD35PoisonmakingProjectState>> | undefined;
}

/** Pure JSON-serializable multi-week Craft (poisonmaking) progress ledger entry (`M233`). */
export interface DnD35PoisonmakingProjectState {
  readonly poisonId: string;
  readonly targetMarketPriceGp: number;
  readonly baseRawCostGp: number;
  readonly usedRawVenomGland: boolean;
  readonly progressGp: number;
  readonly pendingReplacementGoldGp: number;
  readonly weeksSpent: number;
}

/** Dual-axis Heroes of Horror Taint state stored on `DnD35EntityData.taint` (`Gap 10`). */
export interface DnD35ActorTaintState {
  readonly corruption: number;
  readonly depravity: number;
  readonly mildCorruptionSymptom?: string | undefined;
  readonly moderateCorruptionSymptom?: string | undefined;
  readonly severeCorruptionSymptom?: string | undefined;
  readonly mildDepravitySymptom?: string | undefined;
  readonly moderateDepravitySymptom?: string | undefined;
  readonly severeDepravitySymptom?: string | undefined;
}

/** Active manifested weapon state stored on `DnD35EntityData.manifestedWeapon` (`Gap 11`). */
export interface DnD35ActiveManifestedWeaponState {
  readonly profileId: string;
  readonly name: string;
  readonly formId: string;
  readonly damageDice: string;
  readonly damageType: DnD35DamageType;
  readonly critThreatMin: number;
  readonly critMultiplier: number;
  readonly enhancementBonus: number;
  readonly weaponTags: ReadonlyArray<string>;
  readonly dualWieldMode: boolean;
  readonly psychicStrikeCharged: boolean;
  readonly psychicStrikeDice: number;
  readonly psychicStrikeAbilityDamageTarget?: 'int' | 'wis' | 'cha' | undefined;
  readonly activeEnhancementIds: ReadonlyArray<string>;
  readonly attackMode?: 'melee' | 'ranged' | 'ranged_touch' | undefined;
  readonly rangeIncrementFt?: number | undefined;
  readonly maxReachFt?: number | undefined;
  readonly damageAbilityOverride?: AbilityId | undefined;
}

/** Stolen spell/power/effect/resistance ledger entry stored on `DnD35EntityData.stolenArcana` (`Gap 13`). */
export interface DnD35StolenArcanaEntry {
  readonly id: string;
  readonly kind: 'spell' | 'power' | 'spell_effect' | 'energy_resistance';
  readonly spellOrPowerId?: string | undefined;
  readonly level: number;
  readonly casterOrManifesterLevel: number;
  readonly sourceEntityId: number;
  readonly expiresAtTurn: number;
  readonly energyElement?: string | undefined;
  readonly energyResistanceValue?: number | undefined;
  readonly statusId?: string | undefined;
  readonly stolenModifiers?: ReadonlyArray<StatModifier> | undefined;
  readonly stolenTags?: ReadonlyArray<string> | undefined;
  readonly stolenPowerPoints?: number | undefined;
}

/** Active ritual bond record stored on `DnD35EntityData.activeRitualBonds` (`Gap 14`). */
export interface DnD35ActiveRitualBond {
  readonly ritualId: string;
  readonly partnerIds: ReadonlyArray<number>;
  readonly expiresAtTurn: number;
  readonly vengeanceStatusId?: string | undefined;
  readonly vengeanceDurationRounds?: number | undefined;
  readonly vengeanceModifiers?: ReadonlyArray<StatModifier> | undefined;
}

/** Cumulative XP expenditure summary stored on `DnD35EntityData.xpExpenditureSummary` (`Gaps 14, 24`). */
export interface DnD35XpExpenditureSummary {
  readonly totalSpentXp: number;
  readonly restorableSpentXp: number;
}

/** Active Vestige Pact binding entry stored on `DnD35EntityData.boundVestiges` (`Gap 28`). */
export interface DnD35BoundVestigeState {
  readonly vestigeId: string;
  readonly boundTurn: number;
  readonly expiresAtTurn: number;
  readonly goodPact: boolean;
  readonly signSuppressed: boolean;
  readonly disobedienceCount: number;
  readonly cooldownEndsTurnByAbilityId?: Readonly<Record<string, number>> | undefined;
  readonly activeAugmentations?: ReadonlyArray<string> | undefined;
  /** Turn until which all passive and active powers of this vestige are suppressed (e.g. *Vestige Metamagic*). */
  readonly suppressedUntilTurn?: number | undefined;
  /** Granted ability ID foregone at binding time via *Exploit Vestige*. */
  readonly exploitedAbilityId?: string | undefined;
  /** When `true`, the vestige remains permanently bound and cannot expire or be expelled (e.g. *Eternal Bondage*). */
  readonly isPermanent?: boolean | undefined;
}

/** Active concentration tracking payload stored on `DnD35EntityData.activeConcentration` (`B3.3`). */
export interface DnD35ActiveConcentrationState {
  readonly castId: string;
  readonly spellId: string;
  readonly spellLevel: number;
  readonly sourcePath: string;
  readonly startedTurn: number;
  readonly spellName?: string | undefined;
  readonly casterLevel?: number | undefined;
  readonly maxDurationTurns?: number | undefined;
  readonly vigorousMotion?: boolean | undefined;
  readonly requiresStandardActionEachRound?: boolean | undefined;
  readonly maintainedFieldIds?: ReadonlyArray<number> | undefined;
  readonly maintainedEntityIds?: ReadonlyArray<number> | undefined;
  readonly maintainedStatusRefs?: ReadonlyArray<{ readonly entityId: number; readonly effectId: string }> | undefined;
}

/** Pending Repeat Spell delayed echo queued on `DnD35EntityData.pendingSpellEchoes` (`B3.4`). */
export interface DnD35PendingSpellEcho {
  readonly castId: string;
  readonly spellId: string;
  readonly classId: string;
  readonly casterLevel: number;
  readonly targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined };
  readonly targetEntityId?: number | undefined;
  readonly triggerTurn: number;
  readonly remainingTriggers: number;
  readonly metamagicFeatIds?: ReadonlyArray<string> | undefined;
}

/** Touch spell imbued into a melee weapon via Smiting Spell (`B3.6`). */
export interface DnD35ImbuedTouchSpell {
  readonly spellId: string;
  readonly classId: string;
  readonly casterLevel: number;
  readonly expiresTurn: number;
  readonly saveDc: number;
  readonly itemEntityId?: number | undefined;
  readonly metamagicFeatIds?: ReadonlyArray<string> | undefined;
}

/** Unlocked Spell-Like Ability grant stored on an actor (e.g., from Racial Traits or Templates). */
export interface DnD35TemporaryGrantedSlaEntry {
  readonly spellId: string;
  readonly usesRemaining: number;
  readonly maxUses: number;
  readonly casterLevel: number;
  readonly saveDc?: number | undefined;
  readonly sourcePath: string;
}

export interface DnD35ActorSpellLikeAbilityEntry {
  readonly spellId: string;
  readonly usesPerDay: number;
  readonly sharedPoolId?: string | undefined;
  readonly casterLevelFormula: 'total_hd' | 'class_level' | 'racial_hd' | 'fixed' | 'tier_or_caster_level';
  readonly fixedCasterLevel?: number | undefined;
  readonly classId?: string | undefined;
  readonly scalingAbility: AbilityId;
  readonly sourceId: string;
}

/** Unlocked Psi-Like Ability grant stored on an actor (e.g., from Phrenic Creature HD scaling, racial, or Host feats). */
export interface DnD35ActorPsiLikeAbilityEntry {
  readonly powerId: string;
  readonly usesPerDay: number;
  readonly sharedPoolId?: string | undefined;
  readonly manifesterLevelSource: 'total_hd' | 'half_hd' | 'class_level' | 'fixed';
  readonly fixedManifesterLevel?: number | undefined;
  readonly scalingAbility: AbilityId;
  readonly sourceId: string;
}

/** Relational flanking tracking lists maintained on each combatant entity. */
export interface DnD35FlankingRelations {
  /** Entity IDs that this actor is currently flanking. */
  readonly flankingTargetIds: ReadonlyArray<number>;
  /** Entity IDs that are currently flanking this actor. */
  readonly flankedByEntityIds: ReadonlyArray<number>;
}

/** Bonded companion, familiar, mount, cohort, or hireling registered to an actor. */
export interface DnD35CompanionEntry {
  readonly id: string;
  readonly raceId: string;
  readonly name?: string | undefined;
  readonly tags: ReadonlyArray<string>;
  readonly entityId?: number | undefined;
  readonly templateIds?: ReadonlyArray<string> | undefined;
  readonly inheritMasterBaseSaves?: boolean | undefined;
  readonly effectiveHdMode?: 'own' | 'master_total_hd' | undefined;
  readonly effectiveCohortEcl?: number | undefined;
  readonly hpFormula?: 'own' | 'half_master_max_hp' | 'equal_master_max_hp' | undefined;
  readonly respawnPolicy?: 'none' | 'next_dawn' | '1d6_rounds' | undefined;
  readonly awaitingRespawnSinceDay?: number | undefined;
  readonly awaitingRespawnSinceHour?: number | undefined;
  readonly awaitingRespawnUntilTurn?: number | undefined;
  readonly manifestedAwayUntilTurn?: number | undefined;
  readonly grantedTags?: ReadonlyArray<string> | undefined;
  readonly scalingSourceClassId?: string | undefined;
}
