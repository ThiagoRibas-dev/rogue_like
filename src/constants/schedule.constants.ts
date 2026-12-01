/** Canonical diurnal response curve shapes used by Utility AI considerations. */
export enum ResponseCurveKind {
  Linear = 'linear',
  Logistic = 'logistic',
  Quadratic = 'quadratic',
  Threshold = 'threshold'
}

/** Closed set of rule-driven Utility AI consideration inputs evaluated on actors. */
export enum UtilityConsiderationKind {
  NeedDeficit = 'need_deficit',
  ScheduleMatch = 'schedule_match',
  ThreatProximity = 'threat_proximity',
  HpRatio = 'hp_ratio',
  AllyHpLow = 'ally_hp_low',
  BondPresent = 'bond_present',
  TraitTag = 'trait_tag',
  FacetValue = 'facet_value',
  PlaceTagMatch = 'place_tag_match',
  Cohesion = 'cohesion',
  HasAvailableJob = 'has_available_job'
}

/** Canonical acoustic/stealth alertness states tracked on `AIComponent.alertnessState`. */
export enum AIAlertnessLevel {
  Unaware = 'unaware',
  Suspicious = 'suspicious',
  Alerted = 'alerted'
}

/** Canonical built-in behavior identifiers resolved by `ai.system.ts`. */
export enum AIBehaviorKey {
  Hunt = 'hunt',
  Wander = 'wander',
  Flee = 'flee',
  Ranged = 'ranged',
  Spell = 'spell',
  Follow = 'follow',
  Labor = 'labor',
  Routine = 'routine',
  Investigate = 'investigate',
  Wait = 'wait'
}

/** Canonical routine schedule activity identifiers handled natively by `routine.behavior.ts`. */
export enum ScheduleActivityKind {
  Sleep = 'sleep',
  Eat = 'eat',
  Work = 'work',
  Socialize = 'socialize',
  Worship = 'worship',
  Leisure = 'leisure',
  Patrol = 'patrol'
}

/** Cyclic calendar weekday keys ordered sequentially starting on Monday. */
export enum WeekdayKind {
  Monday = 'mon',
  Tuesday = 'tue',
  Wednesday = 'wed',
  Thursday = 'thu',
  Friday = 'fri',
  Saturday = 'sat',
  Sunday = 'sun'
}

/** Ordered list of canonical weekdays (`7` days per week). */
export const WEEKDAY_ORDER: ReadonlyArray<WeekdayKind> = [
  WeekdayKind.Monday,
  WeekdayKind.Tuesday,
  WeekdayKind.Wednesday,
  WeekdayKind.Thursday,
  WeekdayKind.Friday,
  WeekdayKind.Saturday,
  WeekdayKind.Sunday
];

/** Canonical prefix used to tag world anchors for scheduled routines (`place:*`). */
export const PLACE_TAG_PREFIX = 'place:' as const;

/** Canonical semantic place tag for domestic sleeping/home quarters. */
export const PLACE_TAG_HOME = 'place:home' as const;

/** Canonical semantic place tag for town workshops, smithies, shops, and duty posts. */
export const PLACE_TAG_WORKPLACE = 'place:workplace' as const;

/** Canonical semantic place tag for merchant shops and market stalls. */
export const PLACE_TAG_SHOP = 'place:shop' as const;

/** Canonical semantic place tag for taverns, inns, mess halls, and social gathering spots. */
export const PLACE_TAG_TAVERN = 'place:tavern' as const;

/** Canonical semantic place tag for shrines, chapels, and altars. */
export const PLACE_TAG_SHRINE = 'place:shrine' as const;

/** Canonical semantic place tag for guard patrol route waypoints. */
export const PLACE_TAG_PATROL_ROUTE = 'place:patrol_route' as const;

/** Priority tier step used for backward-compatible legacy AI behavior ordering. */
export const UTILITY_LEGACY_PRIORITY_STEP = 1000 as const;

/** Scalar multiplier converting normalized `[0, 1]` consideration utility into behavior score units. */
export const UTILITY_SCORE_BASE = 100 as const;

/** Default anti-thrashing bonus awarded to the previously chosen behavior when Utility AI is active. */
export const DEFAULT_UTILITY_HYSTERESIS_BONUS = 15 as const;

/** Default enemy detection radius (tiles) used by `ThreatProximity` utility considerations. */
export const DEFAULT_THREAT_PROXIMITY_RADIUS = 10 as const;

/** Default search radius (tiles) used by `AllyHpLow`, `BondPresent`, and `Cohesion` utility considerations. */
export const DEFAULT_ALLY_UTILITY_RADIUS = 8 as const;

/** Local wander radius (tiles) around a patrol waypoint when reaching a step or idling on patrol. */
export const ROUTINE_PATROL_STEP_RADIUS = 6 as const;

/** Local wander radius (tiles) around a leisure/socialize anchor when mingling. */
export const ROUTINE_LEISURE_WANDER_RADIUS = 3 as const;

/** Search radius (tiles) when `routine` delegates scheduled work to the colony labor blackboard. */
export const ROUTINE_WORK_SEARCH_RADIUS = 24 as const;

/** Proximity radius (tiles) around a bound place anchor considered "arrived" for routine resolution. */
export const ROUTINE_ANCHOR_PROXIMITY_TILES = 2 as const;

/** Instant nourishment recovery granted when eating a routine meal at a bound tavern/home anchor. */
export const ROUTINE_MEAL_NOURISHMENT_GAIN = 45 as const;

/** Margin below `MAX_NEED_VALUE` above which an actor skips taking a routine meal. */
export const ROUTINE_MEAL_SATIATED_MARGIN = 5 as const;

/** Satiation points restored to `HungerComponent` when taking a routine meal. */
export const ROUTINE_MEAL_SATIATION_GAIN = 400 as const;

/** Passive rest recovery bonus per turn while resting cleanly during scheduled sleep at home. */
export const ROUTINE_SLEEP_REST_BONUS = 5 as const;

/** Maximum facet scale divisor normalizing `[0, 100]` facets into `[0, 1]` utility inputs. */
export const UTILITY_FACET_MAX = 100 as const;

/** Neutral facet value (`50`) when a facet key is omitted on `MemoryComponent.facets`. */
export const UTILITY_FACET_NEUTRAL = 50 as const;

/** Closed-form offscreen hourly rest gain during scheduled `sleep`. */
export const SCHEDULE_OFFSCREEN_SLEEP_REST_RATE = 8 as const;

/** Closed-form offscreen hourly rest drain during scheduled `work` or `patrol`. */
export const SCHEDULE_OFFSCREEN_WORK_REST_DRAIN = 2 as const;

/** Closed-form offscreen hourly nourishment gain during scheduled `eat`. */
export const SCHEDULE_OFFSCREEN_EAT_NOURISHMENT_GAIN = 25 as const;

/** Closed-form offscreen hourly nourishment drain outside scheduled `eat`. */
export const SCHEDULE_OFFSCREEN_NOURISHMENT_DRAIN = 2 as const;

/** Closed-form offscreen hourly social gain during scheduled `socialize` or `leisure`. */
export const SCHEDULE_OFFSCREEN_SOCIAL_GAIN = 10 as const;

/** Closed-form offscreen hourly mild social gain during scheduled `work` or `worship`. */
export const SCHEDULE_OFFSCREEN_WORK_SOCIAL_GAIN = 1 as const;

/** Closed-form offscreen hourly social drain during solitary activities. */
export const SCHEDULE_OFFSCREEN_DEFAULT_SOCIAL_DRAIN = 1 as const;

/** Closed-form offscreen hourly rest drain during non-sleep, non-work daytime activities. */
export const SCHEDULE_OFFSCREEN_DEFAULT_REST_DRAIN = 1 as const;

/** Closed-form offscreen hourly indoor safety/shelter gain during scheduled sleep or active settlement duties. */
export const SCHEDULE_OFFSCREEN_INDOOR_SAFETY_GAIN = 2 as const;

/** Closed-form offscreen hourly comfort gain during scheduled sleep. */
export const SCHEDULE_OFFSCREEN_COMFORT_GAIN = 1 as const;

/** Closed-form offscreen hourly shelter gain during any active scheduled settlement block. */
export const SCHEDULE_OFFSCREEN_ACTIVE_SHELTER_GAIN = 1 as const;

/** Vertical Z-level distance penalty when selecting nearest `place:*` anchors across floors. */
export const SCHEDULE_ANCHOR_Z_WEIGHT = 20 as const;

/** Base specificity score awarded per matching calendar filter on a schedule block. */
export const SCHEDULE_SPECIFICITY_BASE = 1 as const;

/** Specificity score awarded when a schedule block targets explicit `festivalIds`. */
export const SCHEDULE_SPECIFICITY_FESTIVAL_ID = 2 as const;

/** Aggro radius used by `ai.system.ts` during an active `berserk` mental break. */
export const MENTAL_BREAK_BERSERK_AGGRO_RADIUS = 8 as const;

/** HP flee threshold override used by `ai.system.ts` during an active `hide_in_room` mental break. */
export const MENTAL_BREAK_HIDE_HP_THRESHOLD = 2.0 as const;

/** Default linear curve slope when omitted in Utility AI JSON. */
export const DEFAULT_RESPONSE_CURVE_SLOPE = 1 as const;

/** Default logistic S-curve slope when omitted in Utility AI JSON (produces sharp sigmoid transition). */
export const DEFAULT_LOGISTIC_CURVE_SLOPE = 10 as const;

/** Default quadratic curve exponent when omitted in Utility AI JSON. */
export const DEFAULT_RESPONSE_CURVE_EXPONENT = 2 as const;

/** Default midpoint (`[0, 1]`) for logistic curves when omitted in Utility AI JSON. */
export const DEFAULT_RESPONSE_CURVE_MIDPOINT = 0.5 as const;

/** Default binary cutoff threshold (`[0, 1]`) for threshold curves when omitted in Utility AI JSON. */
export const DEFAULT_RESPONSE_CURVE_THRESHOLD = 0.5 as const;
