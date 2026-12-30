import { RelationshipAxisKey } from './personality.constants.ts';

/** Inclusive minimum clamped value for any directed relationship axis (`-100`). */
export const SOCIAL_AXIS_MIN = -100;

/** Inclusive maximum clamped value for any directed relationship axis (`100`). */
export const SOCIAL_AXIS_MAX = 100;

/** Inclusive minimum clamped total directed opinion score (`-100`). */
export const SOCIAL_OPINION_MIN = -100;

/** Inclusive maximum clamped total directed opinion score (`100`). */
export const SOCIAL_OPINION_MAX = 100;

/** Inclusive minimum bond strength (`0`). */
export const SOCIAL_BOND_STRENGTH_MIN = 0;

/** Inclusive maximum bond strength (`100`). */
export const SOCIAL_BOND_STRENGTH_MAX = 100;

/** Soft per-actor cap on tracked pairwise edges enforced during save pruning (`§N.3 #1`). */
export const MAX_TRACKED_RELATIONS_PER_ACTOR = 48;

/** Soft global cap on archived deceased actors retained in `GameState.deceasedActors` (`§N.3 #1`). */
export const MAX_ARCHIVED_DECEASED_ACTORS = 128;

/** Minimum absolute axis magnitude that marks an unbonded deceased memorial edge as significant enough to keep. */
export const SOCIAL_MEMORIAL_SIGNIFICANT_AXIS_THRESHOLD = 40;

/** Minimum absolute active modifier sum that marks an unbonded deceased memorial edge as significant enough to keep. */
export const SOCIAL_MEMORIAL_SIGNIFICANT_MODIFIER_THRESHOLD = 25;

/** Opinion penalty applied while observer holds an active personal grudge against target (`-50`). */
export const GRUDGE_OPINION_PENALTY = -50;

/** Permanent ungrudged opinion threshold (`+25`, squarely Friendly) that forgives and clears a personal grudge. */
export const GRUDGE_FORGIVENESS_OPINION_THRESHOLD = 25;

/** Canonical 4-quadrant interpersonal matrix classifications (plus Neutral fallback). */
export enum InterpersonalQuadrant {
  RomanticDevotion = 'romantic_devotion',
  AntagonisticIntimacy = 'antagonistic_intimacy',
  PlatonicKinship = 'platonic_kinship',
  CoerciveDominance = 'coercive_dominance',
  Neutral = 'neutral'
}

/** Minimum affection required for `InterpersonalQuadrant.RomanticDevotion`. */
export const QUADRANT_ROMANTIC_MIN_AFFECTION = 50;

/** Minimum attraction required for `InterpersonalQuadrant.RomanticDevotion`. */
export const QUADRANT_ROMANTIC_MIN_ATTRACTION = 50;

/** Exclusive upper bound on resentment for `InterpersonalQuadrant.RomanticDevotion`. */
export const QUADRANT_ROMANTIC_MAX_RESENTMENT = 50;

/** Minimum attraction required for `InterpersonalQuadrant.AntagonisticIntimacy`. */
export const QUADRANT_ANTAGONISTIC_MIN_ATTRACTION = 50;

/** Upper affection cutoff qualifying for `InterpersonalQuadrant.AntagonisticIntimacy`. */
export const QUADRANT_ANTAGONISTIC_MAX_AFFECTION = -30;

/** Minimum resentment cutoff qualifying for `InterpersonalQuadrant.AntagonisticIntimacy`. */
export const QUADRANT_ANTAGONISTIC_MIN_RESENTMENT = 50;

/** Minimum affection required for `InterpersonalQuadrant.PlatonicKinship`. */
export const QUADRANT_PLATONIC_MIN_AFFECTION = 60;

/** Maximum attraction allowed for `InterpersonalQuadrant.PlatonicKinship`. */
export const QUADRANT_PLATONIC_MAX_ATTRACTION = 15;

/** Minimum fear/dominance axis required for `InterpersonalQuadrant.CoerciveDominance`. */
export const QUADRANT_COERCIVE_MIN_FEAR_OR_OBEDIENCE = 50;

/** Maximum affection allowed for `InterpersonalQuadrant.CoerciveDominance`. */
export const QUADRANT_COERCIVE_MAX_AFFECTION = 15;

/** Default open axis keys evaluated as dominance drivers alongside `fear`. */
export const DEFAULT_DOMINANCE_AXIS_KEYS: ReadonlyArray<string> = [RelationshipAxisKey.Fear, 'obedience'];

/** Default axis-to-opinion linear contribution weights (overridable via `rules.social.axisOpinionWeights`). */
export const DEFAULT_AXIS_OPINION_WEIGHTS: Readonly<Record<string, number>> = {
  [RelationshipAxisKey.Affection]: 0.5,
  [RelationshipAxisKey.Loyalty]: 0.35,
  [RelationshipAxisKey.Respect]: 0.25,
  [RelationshipAxisKey.Attraction]: 0.15,
  [RelationshipAxisKey.Debt]: 0.15,
  [RelationshipAxisKey.Fear]: -0.2,
  [RelationshipAxisKey.Resentment]: -0.55
};

/** Default weight converting `getEffectiveStandingBetween` into opinion points. */
export const DEFAULT_FACTION_STANDING_OPINION_WEIGHT = 0.5;

/** Default baseline opinion bonus from a `'friendly'` campaign faction matrix relation. */
export const DEFAULT_FACTION_MATRIX_FRIENDLY_OPINION = 15;

/** Default baseline opinion penalty from a `'hostile'` campaign faction matrix relation. */
export const DEFAULT_FACTION_MATRIX_HOSTILE_OPINION = -35;

/** Maximum positive/negative opinion contribution from shared `MemoryComponent.values` compatibility. */
export const DEFAULT_VALUES_COMPATIBILITY_MAX_OPINION = 15;

/** Maximum positive/negative opinion contribution from shared `MemoryComponent.facets` compatibility. */
export const DEFAULT_FACETS_COMPATIBILITY_MAX_OPINION = 10;

/** Reference scale divisor for normalizing `MemoryComponent.values` (`-50..50` / `-100..100`) alignment. */
export const SOCIAL_VALUES_ALIGNMENT_SCALE = 50;

/** Reference scale divisor for normalizing `MemoryComponent.facets` (`0..100`) similarity. */
export const SOCIAL_FACETS_ALIGNMENT_SCALE = 50;

/** Default weight scaling `PreferencesComponent.tagAffinities` matches (`-100..100`) into opinion points. */
export const DEFAULT_PREFERENCE_AFFINITY_OPINION_WEIGHT = 0.2;

/** Default opinion penalty per matched `PreferencesComponent.tabooTags` on target. */
export const DEFAULT_PREFERENCE_TABOO_OPINION_PENALTY = -20;

/** Default opinion bonus per matched `PreferencesComponent.attractionTags` on target. */
export const DEFAULT_PREFERENCE_ATTRACTION_OPINION_BONUS = 10;

/** Default opinion penalty per matched `PreferencesComponent.excludedAttractionTags` on target. */
export const DEFAULT_PREFERENCE_EXCLUDED_ATTRACTION_PENALTY = -10;

/** Default per-strength weight for active social bonds (`strength * weight`, e.g. `100 * 0.25 = 25`). */
export const DEFAULT_BOND_STRENGTH_OPINION_WEIGHT = 0.25;

/** Maximum inclusive opinion score projecting to `'hostile'`. */
export const DEFAULT_ATTITUDE_HOSTILE_MAX_OPINION = -50;

/** Maximum inclusive opinion score projecting to `'unfriendly'`. */
export const DEFAULT_ATTITUDE_UNFRIENDLY_MAX_OPINION = -15;

/** Maximum inclusive opinion score projecting to `'indifferent'`. */
export const DEFAULT_ATTITUDE_INDIFFERENT_MAX_OPINION = 14;

/** Maximum inclusive opinion score projecting to `'friendly'` (above this projects to `'helpful'`). */
export const DEFAULT_ATTITUDE_FRIENDLY_MAX_OPINION = 59;

/** Declarative `BondSlotRecord.roleTags` token hiding a bond from passive Knowledge inspection (`Rule #21`). */
export const BOND_ROLE_TAG_SECRET = 'secret' as const;

/** Declarative `BondSlotRecord.roleTags` token marking familial kinship bonds. */
export const BOND_ROLE_TAG_KIN = 'kin' as const;

/** Declarative `BondSlotRecord.roleTags` token marking direct offspring/child bonds (`succession.system.ts`). */
export const BOND_ROLE_TAG_OFFSPRING = 'offspring' as const;

/** Declarative `BondSlotRecord.roleTags` token marking parent bonds (`succession.system.ts`). */
export const BOND_ROLE_TAG_PARENT = 'parent' as const;

/** Declarative `BondSlotRecord.roleTags` token marking spouse/consort bonds (`succession.system.ts`). */
export const BOND_ROLE_TAG_SPOUSE = 'spouse' as const;

/** Declarative `BondSlotRecord.roleTags` token marking romantic bonds (for breakup/annulment severing). */
export const BOND_ROLE_TAG_ROMANTIC = 'bond:romantic' as const;

/** Declarative `BondSlotRecord.roleTags` token marking allied/friendly bonds. */
export const BOND_ROLE_TAG_ALLY = 'bond:ally' as const;

/** Declarative `BondSlotRecord.roleTags` token marking adversarial/rival bonds. */
export const BOND_ROLE_TAG_RIVAL = 'bond:rival' as const;

/** Declarative `BondSlotRecord.roleTags` token marking campaign family bonds. */
export const BOND_ROLE_TAG_FAMILY = 'bond:family' as const;

/** Declarative `BondSlotRecord.roleTags` token marking household bonds. */
export const BOND_ROLE_TAG_HOUSEHOLD = 'bond:household' as const;

/** Declarative `BondSlotRecord.roleTags` token marking permanent memorialized bonds. */
export const BOND_ROLE_TAG_MEMORIAL = 'memorial' as const;

/** Declarative `BondSlotRecord.roleTags` token marking positive-polarity custom bond kinds. */
export const BOND_ROLE_TAG_POLARITY_POSITIVE = 'bond_polarity:positive' as const;

/** Declarative `BondSlotRecord.roleTags` token marking negative/adversarial-polarity custom bond kinds. */
export const BOND_ROLE_TAG_POLARITY_NEGATIVE = 'bond_polarity:negative' as const;

/** Declarative semantic tag prefix for non-destructive status-effect attitude floors (`attitude_floor:<tier>`). */
export const TAG_PREFIX_ATTITUDE_FLOOR = 'attitude_floor:' as const;

/** Declarative semantic tag prefix overriding an actor's afterlife destination plane (`afterlife_plane:<id>`). */
export const TAG_PREFIX_AFTERLIFE_PLANE = 'afterlife_plane:' as const;

/** Declarative actor tag indicating death banishes the actor to its native plane without leaving a corpse. */
export const TAG_DEATH_BANISH_NATIVE_PLANE = 'death_disposition:banish_native_plane' as const;

/** Declarative actor tag indicating death destroys the actor's soul (blocking standard resurrection). */
export const TAG_DEATH_SOUL_DESTROYED = 'death_disposition:soul_destroyed' as const;

/** Declarative actor tag indicating the actor reforms via a phylactery upon bodily destruction. */
export const TAG_DEATH_PHYLACTERY = 'death_disposition:phylactery' as const;

/** Declarative actor tags marking an actor eligible for deceased archival even without active social edges. */
export const ARCHIVABLE_ACTOR_TAGS: ReadonlyArray<string> = ['unique', 'notable', 'resurrectable', 'afterlife_soul'];

/** Canonical timed opinion modifier ID emitted when an ally suffers friendly fire. */
export const OPINION_MOD_FRIENDLY_FIRE_ID = 'hit_by_friendly_fire' as const;

/** Human-readable diegetic label for the friendly-fire timed opinion modifier. */
export const OPINION_MOD_FRIENDLY_FIRE_LABEL = 'Hit by friendly fire' as const;

/** Per-stack opinion penalty applied on a friendly-fire hit (`-15`). */
export const OPINION_MOD_FRIENDLY_FIRE_VALUE = -15;

/** Maximum stack count for repeated friendly-fire opinion penalties (`3`). */
export const OPINION_MOD_FRIENDLY_FIRE_MAX_STACKS = 3;

/** Linear daily opinion decay rate for friendly-fire penalties (`5` points/day). */
export const OPINION_MOD_FRIENDLY_FIRE_DECAY_PER_DAY = 5;

/** Default expiry duration in turns for friendly-fire opinion modifiers (`400` turns). */
export const OPINION_MOD_FRIENDLY_FIRE_DURATION_TURNS = 400;

/** Floating-point epsilon below which decayed modifier magnitudes count as zero. */
export const SOCIAL_AXIS_EPSILON = 0.001;

/** Maximum number of diegetic key motive labels shown in normal Look/Inspect tooltips. */
export const MAX_TOOLTIP_KEY_MOTIVES = 3;

/** Maximum number of visible third-party bonds shown in normal Look/Inspect tooltips. */
export const MAX_TOOLTIP_THIRD_PARTY_BONDS = 3;

/** Default attitude step-down mapping applied when an active personal grudge is held (overridable via `rules.social.grudgeAttitudeStepMap` or Cartridge `resolveGrudgePolicy`). */
export const DEFAULT_GRUDGE_ATTITUDE_STEP_MAP: Readonly<
  Record<
    'hostile' | 'unfriendly' | 'indifferent' | 'neutral' | 'friendly' | 'helpful',
    'hostile' | 'unfriendly' | 'indifferent' | 'neutral' | 'friendly' | 'helpful'
  >
> = {
  helpful: 'indifferent',
  friendly: 'indifferent',
  indifferent: 'hostile',
  neutral: 'hostile',
  unfriendly: 'hostile',
  hostile: 'hostile'
};

/** Default opinion score anchors for explicitly authored non-neutral `AttitudeComponent` values (overridable via `rules.social.authoredAttitudeOpinionAnchors`). */
export const DEFAULT_AUTHORED_ATTITUDE_OPINION_ANCHORS: Readonly<
  Record<'hostile' | 'unfriendly' | 'indifferent' | 'neutral' | 'friendly' | 'helpful', number>
> = {
  hostile: -60,
  unfriendly: -25,
  indifferent: 0,
  neutral: 0,
  friendly: 30,
  helpful: 65
};

/** Default opinion bonus per attitude step gained through Diplomacy persuasion (overridable via `rules.social.diplomacyOpinionStepBonus`). */
export const DEFAULT_DIPLOMACY_OPINION_STEP_BONUS = 30;

/** Canonical timed opinion modifier ID emitted when Diplomacy improves an actor's attitude. */
export const OPINION_MOD_DIPLOMACY_ID = 'diplomacy_persuasion' as const;

/** Human-readable diegetic label for persuasive Diplomacy opinion modifiers. */
export const OPINION_MOD_DIPLOMACY_LABEL = 'Persuasive diplomacy' as const;

/** Linear daily decay rate for persuasive Diplomacy opinion modifiers (`2` points/day). */
export const OPINION_MOD_DIPLOMACY_DECAY_PER_DAY = 2;

/** Default duration in turns for persuasive Diplomacy opinion modifiers (`400` turns). */
export const OPINION_MOD_DIPLOMACY_DURATION_TURNS = 400;

/** Maximum stack count for persuasive Diplomacy opinion modifiers (`2`). */
export const OPINION_MOD_DIPLOMACY_MAX_STACKS = 2;

/** Canonical timed opinion modifier ID emitted when a witness sees aggression against an ally. */
export const OPINION_MOD_WITNESSED_CRIME_ID = 'witnessed_crime' as const;

/** Human-readable diegetic label for witnessed aggression opinion modifiers. */
export const OPINION_MOD_WITNESSED_CRIME_LABEL = 'Witnessed aggression' as const;

/** Default opinion penalty applied to witnesses of a faction crime (`-30`, overridable via `rules.social.witnessedCrimeOpinionPenalty`). */
export const OPINION_MOD_WITNESSED_CRIME_VALUE = -30;

/** Linear daily decay rate for witnessed aggression opinion penalties (`5` points/day). */
export const OPINION_MOD_WITNESSED_CRIME_DECAY_PER_DAY = 5;

/** Default duration in turns for witnessed aggression opinion penalties (`400` turns). */
export const OPINION_MOD_WITNESSED_CRIME_DURATION_TURNS = 400;

/** Maximum stack count for witnessed aggression opinion penalties (`2`). */
export const OPINION_MOD_WITNESSED_CRIME_MAX_STACKS = 2;

/** Base weight applied to facet similarity before scaling by facet prominence (`0.5`). */
export const FACET_COMPATIBILITY_BASE_WEIGHT = 0.5;

/** Additional prominence multiplier applied to facet similarity when the observer holds a strong facet (`0.5`). */
export const FACET_COMPATIBILITY_PROMINENCE_WEIGHT = 0.5;

/** Tenth-decimal rounding factor used for itemized opinion breakdown contributions (`10`). */
export const OPINION_ROUNDING_FACTOR = 10;

/** Declarative Cartridge `StatModifier` target shifting an actor's personal grudge opinion penalty. */
export const STAT_TARGET_GRUDGE_OPINION_PENALTY = 'grudge_opinion_penalty' as const;

/** Declarative Cartridge `StatModifier` target shifting an actor's permanent grudge forgiveness threshold. */
export const STAT_TARGET_GRUDGE_FORGIVENESS_THRESHOLD = 'grudge_forgiveness_threshold' as const;

/** Default HP restoration ratio (`1.0` = full HP) when `restoreDeceasedActorToWorld` omits explicit HP options. */
export const DEFAULT_RESURRECTION_HP_RATIO = 1;

/** Canonical dialogue tree ID synthesized for the Stage 1 Dynamic Dialogue Hub (`§P.1`). */
export const PROCEDURAL_HUB_DIALOGUE_ID = '__procedural_hub__' as const;

/** Root node ID within the synthesized Stage 1 Dynamic Dialogue Hub. */
export const PROCEDURAL_HUB_ROOT_NODE_ID = 'hub_root' as const;

/** Social & personal branch node ID within the synthesized Stage 1 Dynamic Dialogue Hub. */
export const PROCEDURAL_HUB_SOCIAL_BRANCH_NODE_ID = 'hub_social_branch' as const;

/** Gift selection branch node ID within the synthesized Stage 1 Dynamic Dialogue Hub. */
export const PROCEDURAL_HUB_GIFT_BRANCH_NODE_ID = 'hub_gift_branch' as const;

/** Canonical dialogue tree ID synthesized for deceased soul commune & resurrection negotiation (`M221A`). */
export const DECEASED_SOUL_DIALOGUE_ID = '__deceased_soul_dialogue__' as const;

/** Root node ID within the deceased soul dialogue tree (`M221A`). */
export const DECEASED_SOUL_ROOT_NODE_ID = 'deceased_soul_root' as const;

/** Baseline URR-style conversation patience capacity when an edge has no `currentPatience` initialized (`100`). */
export const DEFAULT_CONVERSATION_PATIENCE_MAX = 100;

/** Minimum conversation patience floor (`0`) below which an NPC refuses further social actions until recovery. */
export const CONVERSATION_PATIENCE_FLOOR = 0;

/** Default recovery lockout window in world hours when an NPC's conversation patience reaches 0 (`4` hours). */
export const DEFAULT_PATIENCE_EXHAUSTION_LOCKOUT_HOURS = 4;

/** Patience restored per elapsed world hour when not locked out (`25` points/hour). */
export const PATIENCE_RECOVERY_PER_WORLD_HOUR = 25;

/** Default maximum 3D LoS witness check distance (in tiles) for spatial privacy evaluation (`8` tiles). */
export const DEFAULT_PRIVACY_MAX_WITNESS_DISTANCE_TILES = 8;

/** Fallback witness proximity radius (in tiles) under `'relaxed_room'` privacy mode when no room bounds exist (`2` tiles). */
export const RELAXED_PRIVACY_UNBOUNDED_WITNESS_RADIUS_TILES = 2;

/** Default maximum tactical bond synergy range (in tiles) when not overridden by `BondTypeDefinition` (`3` tiles). */
export const DEFAULT_BOND_SYNERGY_MAX_RANGE_TILES = 3;

/** Default maximum tactical rivalry synergy range (in tiles) (`5` tiles). */
export const DEFAULT_RIVAL_BOND_SYNERGY_MAX_RANGE_TILES = 5;

/** Minimum Intelligent creature INT score threshold in D&D 3.5e for sentient romance/intimacy consent (`3`). */
export const DND35E_SENTIENT_CONSENT_MIN_INT = 3;

/** Default bond strength assigned when a social action establishes a new relationship bond (`75`). */
export const DEFAULT_GRANTED_BOND_STRENGTH = 75;

/** Default timed opinion modifier duration (in turns) for social action impressions (`400` turns). */
export const DEFAULT_SOCIAL_ACTION_MODIFIER_DURATION_TURNS = 400;

/** Default daily decay rate for timed opinion modifiers created by social actions (`5` points/day). */
export const DEFAULT_SOCIAL_ACTION_MODIFIER_DECAY_PER_DAY = 5;

/** Default maximum stack count for timed opinion modifiers created by social actions (`3`). */
export const DEFAULT_SOCIAL_ACTION_MODIFIER_MAX_STACKS = 3;

/** Default timed opinion modifier duration (in turns) for exclusivity breach / betrayal impressions (`1200` turns). */
export const DEFAULT_EXCLUSIVITY_BREACH_MODIFIER_DURATION_TURNS = 1200;

/** Default opinion penalty applied to an aggrieved partner when a bond exclusivity clause is breached (`-45`). */
export const DEFAULT_EXCLUSIVITY_BREACH_OPINION_PENALTY = -45;

/** Default resentment axis gain on an aggrieved partner when a bond exclusivity clause is breached (`45`). */
export const DEFAULT_EXCLUSIVITY_BREACH_RESENTMENT_DELTA = 45;

/** Default affection axis loss on an aggrieved partner when a bond exclusivity clause is breached (`-35`). */
export const DEFAULT_EXCLUSIVITY_BREACH_AFFECTION_DELTA = -35;

/** Default loyalty axis loss on an aggrieved partner when a bond exclusivity clause is breached (`-40`). */
export const DEFAULT_EXCLUSIVITY_BREACH_LOYALTY_DELTA = -40;

/** Minimum affinity weight in `PreferencesComponent.tagAffinities` qualifying a gifted item as `'loved'` (`40`). */
export const GIFT_PREFERENCE_LOVED_MIN_AFFINITY = 40;

/** Minimum affinity weight in `PreferencesComponent.tagAffinities` qualifying a gifted item as `'liked'` (`10`). */
export const GIFT_PREFERENCE_LIKED_MIN_AFFINITY = 10;

/** Maximum affinity weight in `PreferencesComponent.tagAffinities` qualifying a gifted item as `'disliked'` (`-10`). */
export const GIFT_PREFERENCE_DISLIKED_MAX_AFFINITY = -10;

/** Specificity score multiplier per `priority` unit on a `DialogueSnippetRule` (`10`). */
export const DIALOGUE_RULE_PRIORITY_WEIGHT = 10;

/** Specificity score bonus per matched mandatory `allOf` predicate on a `DialogueSnippetRule` (`15`). */
export const DIALOGUE_RULE_ALL_OF_PREDICATE_WEIGHT = 15;

/** Alias for {@link PROCEDURAL_HUB_SOCIAL_BRANCH_NODE_ID}. */
export const PROCEDURAL_HUB_SOCIAL_NODE_ID = PROCEDURAL_HUB_SOCIAL_BRANCH_NODE_ID;

/** Alias for {@link PROCEDURAL_HUB_GIFT_BRANCH_NODE_ID}. */
export const PROCEDURAL_HUB_GIFT_NODE_ID = PROCEDURAL_HUB_GIFT_BRANCH_NODE_ID;

/** Alias for {@link DEFAULT_CONVERSATION_PATIENCE_MAX}. */
export const DEFAULT_MAX_SOCIAL_PATIENCE = DEFAULT_CONVERSATION_PATIENCE_MAX;

/** Alias for {@link DEFAULT_PATIENCE_EXHAUSTION_LOCKOUT_HOURS}. */
export const DEFAULT_PATIENCE_LOCKOUT_HOURS = DEFAULT_PATIENCE_EXHAUSTION_LOCKOUT_HOURS;

/** Alias for {@link PATIENCE_RECOVERY_PER_WORLD_HOUR}. */
export const DEFAULT_PATIENCE_RECOVERY_PER_HOUR = PATIENCE_RECOVERY_PER_WORLD_HOUR;

/** Alias for {@link DEFAULT_EXCLUSIVITY_BREACH_OPINION_PENALTY}. */
export const EXCLUSIVITY_BREACH_OPINION_DELTA = DEFAULT_EXCLUSIVITY_BREACH_OPINION_PENALTY;

/** Alias for {@link DEFAULT_EXCLUSIVITY_BREACH_RESENTMENT_DELTA}. */
export const EXCLUSIVITY_BREACH_RESENTMENT_DELTA = DEFAULT_EXCLUSIVITY_BREACH_RESENTMENT_DELTA;

/** Alias for {@link DEFAULT_EXCLUSIVITY_BREACH_LOYALTY_DELTA}. */
export const EXCLUSIVITY_BREACH_LOYALTY_DELTA = DEFAULT_EXCLUSIVITY_BREACH_LOYALTY_DELTA;

/** Alias for {@link GIFT_PREFERENCE_LOVED_MIN_AFFINITY}. */
export const GIFT_LOVED_AFFINITY_THRESHOLD = GIFT_PREFERENCE_LOVED_MIN_AFFINITY;

/** Alias for {@link GIFT_PREFERENCE_LIKED_MIN_AFFINITY}. */
export const GIFT_LIKED_AFFINITY_THRESHOLD = GIFT_PREFERENCE_LIKED_MIN_AFFINITY;

/** Alias for {@link GIFT_PREFERENCE_DISLIKED_MAX_AFFINITY}. */
export const GIFT_DISLIKED_AFFINITY_THRESHOLD = GIFT_PREFERENCE_DISLIKED_MAX_AFFINITY;

/** Affection axis gain when an actor receives a gift matching a `'loved'` preference tag (`+18`). */
export const GIFT_LOVED_AFFECTION_DELTA = 18;

/** Timed opinion modifier value when an actor receives a `'loved'` gift (`+25`). */
export const GIFT_LOVED_OPINION_DELTA = 25;

/** Affection axis gain when an actor receives a `'liked'` or neutral gift (`+8`). */
export const GIFT_LIKED_AFFECTION_DELTA = 8;

/** Timed opinion modifier value when an actor receives a `'liked'` or neutral gift (`+12`). */
export const GIFT_LIKED_OPINION_DELTA = 12;

/** Affection axis loss when an actor receives a `'disliked'` or taboo gift (`-12`). */
export const GIFT_DISLIKED_AFFECTION_DELTA = -12;

/** Resentment axis gain when an actor receives a `'disliked'` or taboo gift (`+15`). */
export const GIFT_DISLIKED_RESENTMENT_DELTA = 15;

/** Timed opinion modifier penalty when an actor receives a `'disliked'` or taboo gift (`-20`). */
export const GIFT_DISLIKED_OPINION_DELTA = -20;

/** Alias for {@link DIALOGUE_RULE_PRIORITY_WEIGHT}. */
export const RUSKIN_PRIORITY_SCORE_WEIGHT = DIALOGUE_RULE_PRIORITY_WEIGHT;

/** Alias for {@link DIALOGUE_RULE_ALL_OF_PREDICATE_WEIGHT}. */
export const RUSKIN_PREDICATE_SPECIFICITY_WEIGHT = DIALOGUE_RULE_ALL_OF_PREDICATE_WEIGHT;

/** Special rumor propagation rule ID for witnessed deeds and scandal secrets (`M206`). */
export const DEED_GOSSIP_RUMOR_RULE_ID = '__deed_witnessed_gossip__' as const;

/** Soft global cap on normalized `SecretRecord` entries retained in `GameState.socialSecrets` (`§N.3 #1`). */
export const MAX_STORED_SECRETS = 128;

/** Soft global cap on normalized `HookRecord` entries retained in `GameState.socialHooks` (`§N.3 #1`). */
export const MAX_STORED_HOOKS = 128;

/** Default minimum deed severity (`35`) for a covert/taboo/exclusivity act to create a `SecretRecord`. */
export const DEFAULT_SECRET_MIN_SEVERITY = 35;

/** Minimum secret severity (`65`) that yields a `'strong'` blackmail hook rather than a `'weak'` hook. */
export const HOOK_STRONG_SEVERITY_THRESHOLD = 65;

/** Default expiration window (in world days) for single-use weak hooks (`4` days; overridable in `rules.social`). */
export const DEFAULT_WEAK_HOOK_DURATION_DAYS = 4;

/** Default reuse cooldown (in world days) after pressing a strong hook (`2` days; overridable in `rules.social`). */
export const DEFAULT_STRONG_HOOK_COOLDOWN_DAYS = 2;

/** Skill DC reduction applied when spending a weak hook on a social check (`5`). */
export const HOOK_WEAK_SOCIAL_DC_BONUS = 5;

/** Skill DC reduction applied when spending a strong hook on a social check (`10`). */
export const HOOK_STRONG_SOCIAL_DC_BONUS = 10;

/** Classic social contest power bonus when spending a weak hook (`25`). */
export const HOOK_WEAK_CONTEST_POWER_BONUS = 25;

/** Classic social contest power bonus when spending a strong hook (`50`). */
export const HOOK_STRONG_CONTEST_POWER_BONUS = 50;

/** Session markup discount applied when explicitly calling in a weak hook against a merchant (`-0.2`). */
export const HOOK_WEAK_CALL_IN_MARKUP_DELTA = -0.2;

/** Session markup discount applied when explicitly calling in a strong hook against a merchant (`-0.35`). */
export const HOOK_STRONG_CALL_IN_MARKUP_DELTA = -0.35;

/** Passive `fear` axis bump when a blackmail hook is established (`20` weak / `35` strong). */
export const HOOK_BLACKMAIL_WEAK_FEAR_DELTA = 20;
export const HOOK_BLACKMAIL_STRONG_FEAR_DELTA = 35;

/** Passive `resentment` axis bump when a blackmail hook is established (`20` weak / `30` strong). */
export const HOOK_BLACKMAIL_WEAK_RESENTMENT_DELTA = 20;
export const HOOK_BLACKMAIL_STRONG_RESENTMENT_DELTA = 30;

/** Passive `debt` axis bump when a non-coercive favor/oath/debt hook is established (`25` weak / `45` strong). */
export const HOOK_FAVOR_WEAK_DEBT_DELTA = 25;
export const HOOK_FAVOR_STRONG_DEBT_DELTA = 45;

/** Minimum URR `getWillingnessToShare` score (`10`) required for an NPC to divulge a secret rumor via gossip without leverage. */
export const SECRET_GOSSIP_MIN_WILLINGNESS_TO_SHARE = 10;

/** Deity favor thresholds classifying qualitative diegetic piety tiers (`anathema`..`chosen`). */
export const DEITY_FAVOR_CHOSEN_THRESHOLD = 60;
export const DEITY_FAVOR_FAVORED_THRESHOLD = 25;
export const DEITY_FAVOR_DISFAVORED_THRESHOLD = -15;
export const DEITY_FAVOR_ANATHEMA_THRESHOLD = -45;

/** Shared-deity opinion contributions inside `computeDirectedOpinion` (`§K.4`, Option 2). */
export const SHARED_DEITY_CHOSEN_OPINION_BONUS = 25;
export const SHARED_DEITY_FAVORED_OPINION_BONUS = 15;
export const SHARED_DEITY_PENANCE_OPINION_PENALTY = -20;
export const SHARED_DEITY_ANATHEMA_OPINION_PENALTY = -35;

/** Severity amplification multipliers when a negative deed targets a witness's kin/spouse (`2.0`) or positive bond (`1.5`). */
export const DEED_KIN_BOND_SEVERITY_MULTIPLIER = 2.0;
export const DEED_POSITIVE_BOND_SEVERITY_MULTIPLIER = 1.5;

/** Base witness opinion penalties/bonuses emitted by `evaluateWitnessedDeed`. */
export const DEED_KIN_HARMED_OPINION_BASE = -30;
export const DEED_KIN_HARMED_RESENTMENT_BASE = 30;
export const DEED_TABOO_OPINION_PENALTY = -25;
export const DEED_VALUE_CLASH_OPINION_PENALTY = -15;
export const DEED_VIRTUE_OPINION_BONUS = 15;
export const DEED_VIRTUE_RESPECT_DELTA = 10;
export const DEED_OPINION_DECAY_PER_DAY = 3;
export const DEED_OPINION_DURATION_TURNS = 800;

/** Canonical timed opinion modifier IDs emitted by `evaluateWitnessedDeed` and `secrets_hooks.system.ts`. */
export const OPINION_MOD_KIN_HARMED_ID = 'kin_harmed' as const;
export const OPINION_MOD_WITNESSED_TABOO_ID = 'witnessed_taboo' as const;
export const OPINION_MOD_WITNESSED_VALUE_CLASH_ID = 'witnessed_value_clash' as const;
export const OPINION_MOD_WITNESSED_VIRTUE_ID = 'witnessed_virtue' as const;
export const OPINION_MOD_BLACKMAILED_ID = 'blackmailed' as const;
export const OPINION_MOD_BLACKMAILED_VALUE = -25;
export const OPINION_MOD_SECRET_EXPOSED_ID = 'exposed_my_secret' as const;
export const OPINION_MOD_SECRET_EXPOSED_VALUE = -40;
export const OPINION_MOD_SCANDAL_WITNESSED_ID = 'public_scandal' as const;
export const OPINION_MOD_SCANDAL_WITNESSED_VALUE = -20;

/** Canonical deed semantic tag constants used across `evaluateWitnessedDeed`, religion, invariants, and secrets. */
export const DEED_TAG = {
  AttackNonHostile: 'act:attack_nonhostile',
  Kill: 'act:kill',
  KillNonHostile: 'act:kill_nonhostile',
  KillHostile: 'act:kill_hostile',
  Assault: 'act:assault',
  Murder: 'act:murder',
  HarmInnocent: 'act:harm_innocent',
  Theft: 'act:theft',
  Desecration: 'act:desecration',
  Necromancy: 'act:necromancy',
  Bribery: 'act:bribery',
  OathBreach: 'act:oath_breach',
  ExclusivityBreach: 'act:exclusivity_breach',
  Infidelity: 'act:infidelity',
  Blackmail: 'act:blackmail',
  Conspiracy: 'act:conspiracy',
  EvilAct: 'act:evil_act',
  Charity: 'act:charity',
  Mercy: 'act:mercy',
  ProtectInnocent: 'act:protect_innocent',
  Atonement: 'act:atonement',
  Heroism: 'act:heroism',
  DesecrateNature: 'act:desecrate_nature',
  PoisonUse: 'act:poison_use',
  Torture: 'act:torture',
  Slavery: 'act:slavery',
  Betrayal: 'act:betrayal',
  Apostasy: 'act:apostasy',
  AbandonAlly: 'act:abandon_ally',
  Contraband: 'act:contraband'
} as const;

/** Standing thresholds classifying qualitative diegetic standing tiers for `DialogueContextFactBag`. */
export const STANDING_TIER_REVERED_THRESHOLD = 100;
export const STANDING_TIER_RESPECTED_THRESHOLD = 35;
export const STANDING_TIER_DISTRUSTED_THRESHOLD = -20;
export const STANDING_TIER_REVILED_THRESHOLD = -50;

/** Minimum tag affinity (`+70`) qualifying an item offering as `'sacred'` (eligible for rival shrine takeover). */
export const TAG_AFFINITY_SACRED_MIN = 70;

/** Maximum tag affinity (`-40`) qualifying an item offering as `'abhorred'` sacrilege. */
export const TAG_AFFINITY_ABHORRED_MAX = -40;

/** Minimum `tagAffinities['deity:<id>']` score (`+25`) marking another patron as `'allied'`. */
export const DEITY_RELATION_ALLIED_MIN = 25;

/** Maximum `tagAffinities['deity:<id>']` score (`-25`) marking another patron as `'rival'`. */
export const DEITY_RELATION_RIVAL_MAX = -25;

/** Baseline favor granted by an accepted neutral altar offering (`6`). */
export const DEITY_OFFERING_BASE_FAVOR = 6;
export const DEITY_OFFERING_NEUTRAL_FAVOR_BONUS = 6;
export const DEITY_OFFERING_LIKED_FAVOR_BONUS = 12;
export const DEITY_OFFERING_LOVED_FAVOR_BONUS = 20;
export const DEITY_OFFERING_SACRED_FAVOR_BONUS = 30;

/** Divisor scaling positive `tagAffinities` score (`10..100`) into additional altar offering favor (`4`). */
export const DEITY_OFFERING_FAVOR_SCALE_DIVISOR = 4;

/** Divisor scaling item `baseValue` into additional altar offering favor (`25`). */
export const DEITY_OFFERING_VALUE_DIVISOR = 25;

/** Maximum bonus favor granted by an offered item's monetary value (`10`). */
export const DEITY_OFFERING_MAX_VALUE_BONUS = 10;
export const DEITY_OFFERING_VALUE_MAX_BONUS = 10;

/** Favor penalty applied when an actor offers a `'disliked'` item at an altar (`-6`). */
export const DEITY_OFFERING_DISLIKED_FAVOR_PENALTY = -6;

/** Favor penalty applied when an actor offers an `'abhorred'` / taboo item at an altar (`-20`). */
export const DEITY_OFFERING_ABHORRED_FAVOR_PENALTY = -20;

/** Penance debt added when an actor offers an `'abhorred'` / taboo item at an altar (`15`). */
export const DEITY_OFFERING_ABHORRED_PENANCE = 15;
export const DEITY_OFFERING_ABHORRED_PENANCE_DEBT = 15;

/** Default cooldown in turns between divine prayer interventions (`200` turns). */
export const DEITY_PRAYER_INTERVENTION_DEFAULT_COOLDOWN_TURNS = 200;
export const DEITY_DEFAULT_PRAYER_INTERVENTION_COOLDOWN_TURNS = 200;

/** Minimum patron favor score required to reconsecrate a rival deity's altar (`25` = `'favored'`). */
export const DEITY_ALTAR_TAKEOVER_MIN_FAVOR = 25;

/** Default severity emitted with `DEED_TAG.Desecration` when converting a rival deity's shrine (`70`). */
export const DEITY_ALTAR_TAKEOVER_DESECRATION_SEVERITY = 70;
export const DEITY_ALTAR_TAKEOVER_PENANCE_ON_DESECRATOR = 70;

/** Default favor bonus granted by a patron upon converting a rival shrine (`15`). */
export const DEITY_ALTAR_TAKEOVER_FAVOR_BONUS = 15;

/** Default duration in turns for apostasy / desecration divine wrath status (`100` turns). */
export const DEITY_APOSTASY_WRATH_DEFAULT_DURATION_TURNS = 100;
export const DEITY_DEFAULT_WRATH_DURATION_TURNS = 100;

/** Indirect read-time opinion weight projecting a clergy observer's patron `tagAffinities` onto target social tags (`0.2`). */
export const DEITY_CLERGY_OPINION_AFFINITY_WEIGHT = 0.2;

/** Indirect read-time opinion weight projecting a devout (`favored`/`chosen`) observer's patron `tagAffinities` (`0.1`). */
export const DEITY_DEVOUT_OPINION_AFFINITY_WEIGHT = 0.1;

/** Automatic edict favor bonus when a worshiper slays a target matching their patron's sworn enemy / taboo tags (`+6`). */
export const DEITY_ENEMY_SLAIN_AUTO_FAVOR_BONUS = 6;

/** Automatic anathema favor penalty when a worshiper harms a non-hostile target matching their patron's favored tags (`-12`). */
export const DEITY_ALLY_HARMED_AUTO_FAVOR_PENALTY = -12;

/** Automatic penance debt added when a worshiper harms a non-hostile target matching their patron's favored tags (`10`). */
export const DEITY_ALLY_HARMED_AUTO_PENANCE = 10;

/** Merchant tags designating black-market fences willing to buy jurisdictional contraband. */
export const CONTRABAND_FENCE_TAGS: ReadonlySet<string> = new Set(['black_market', 'role:fence']);
