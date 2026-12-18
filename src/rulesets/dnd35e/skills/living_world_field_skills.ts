import {
  DEFAULT_HOURS_PER_DAY,
  DEFAULT_SATIATION_LOSS_PER_STANDARD_TURN,
  DEFAULT_SECONDS_PER_TURN,
  MINUTES_PER_HOUR,
  SECONDS_PER_MINUTE
} from '../../../constants/world_clock.constants.ts';
import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { executeDowntimeActivity } from '../../../systems/downtime_activity.system.ts';
import { ComponentType } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { DND35E_CP_PER_GP } from '../currency.ts';
import { dndFloor } from '../math/multipliers.ts';
import type { LivingWorldSkillResult } from './living_world_intel_skills.ts';
import { resolveActorSkillCheckWithReactions } from './skill_verb_helpers.ts';

const TURNS_PER_MINUTE = SECONDS_PER_MINUTE / DEFAULT_SECONDS_PER_TURN;
const TURNS_PER_HOUR = MINUTES_PER_HOUR * TURNS_PER_MINUTE;
const DAYS_PER_WORK_WEEK = 7;

const SLEIGHT_OF_HAND_PICKPOCKET_DC = 20;

const SURVIVAL_FORAGE_BASE_DC = 10;
const SURVIVAL_FORAGE_MARGIN_DIVISOR = 2;
const SURVIVAL_TRACK_BASE_DC = 10;
const DAILY_RATION_SATIATION = Math.round(
  DEFAULT_SATIATION_LOSS_PER_STANDARD_TURN * DEFAULT_HOURS_PER_DAY * TURNS_PER_HOUR
);

/** Environmental harshness tiers for PHB p. 83 Survival foraging. */
export type SurvivalEnvironmentTier = 'normal' | 'inhospitable' | 'barren';

const SURVIVAL_FORAGE_MODIFIER_BY_ENV: Readonly<Record<SurvivalEnvironmentTier, number>> = {
  normal: 0,
  inhospitable: 5,
  barren: 10
};

/**
 * Resolves a D&D 3.5e **Profession** week of work (PHB p. 80): advances 1 week and earns `floor(check / 2)` gp.
 */
export function resolveProfessionWorkWeek(
  state: GameState,
  actorId: EntityId,
  options: { readonly takeMode?: 'roll' | 'take10' | undefined; readonly forcedD20?: number | undefined } = {}
): LivingWorldSkillResult & { readonly gpEarned: number } {
  const turnsElapsed = DAYS_PER_WORK_WEEK * DEFAULT_HOURS_PER_DAY * TURNS_PER_HOUR;
  const res = resolveActorSkillCheckWithReactions(
    state,
    actorId,
    'profession',
    1,
    options.takeMode ?? 'take10',
    ['skill:profession'],
    options.forcedD20
  );
  const gpEarned = res.check.success ? Math.max(0, dndFloor(res.check.totalRoll / 2)) : 0;
  const dt = executeDowntimeActivity(res.state, {
    actorId,
    turnsElapsed,
    currencyDeltaBaseUnits: gpEarned * DND35E_CP_PER_GP,
    logMessage: `[Profession] Earned ${gpEarned} gp after a week of honest work (check ${res.check.totalRoll}).`
  });
  return {
    state: dt.state,
    success: res.check.success,
    checkTotal: res.check.totalRoll,
    dc: 1,
    turnsElapsed: dt.turnsAdvanced,
    gpEarned
  };
}

/**
 * Resolves a D&D 3.5e **Sleight of Hand** palm/lift attempt (PHB p. 81):
 * beats DC 20 to lift a small item cleanly; if an observer Spot check beats the result, records a witness crime bounty.
 */
export function resolveSleightOfHandCheck(
  state: GameState,
  actorId: EntityId,
  options: {
    readonly observerId?: EntityId | undefined;
    readonly forcedD20?: number | undefined;
    readonly forcedObserverD20?: number | undefined;
  } = {}
): LivingWorldSkillResult & { readonly spotted: boolean } {
  const liftRes = resolveActorSkillCheckWithReactions(
    state,
    actorId,
    'sleight_of_hand',
    SLEIGHT_OF_HAND_PICKPOCKET_DC,
    'roll',
    ['skill:sleight_of_hand'],
    options.forcedD20
  );
  let nextState = liftRes.state;
  let spotted = false;
  if (options.observerId !== undefined && getComponent(nextState, options.observerId, ComponentType.Fighter)) {
    const spotRes = resolveActorSkillCheckWithReactions(
      nextState,
      options.observerId,
      'spot',
      liftRes.check.totalRoll,
      'roll',
      ['skill:spot'],
      options.forcedObserverD20
    );
    nextState = spotRes.state;
    spotted = spotRes.check.totalRoll > liftRes.check.totalRoll;
  }
  const dt = executeDowntimeActivity(nextState, {
    actorId,
    turnsElapsed: 1,
    ...(spotted
      ? {
          crimeOffense: {
            offenderEntityId: actorId,
            deedTags: ['act:theft', 'theft', 'sleight_of_hand']
          }
        }
      : {}),
    logMessage: spotted
      ? `[Sleight of Hand] Caught red-handed! (roll ${liftRes.check.totalRoll})`
      : liftRes.check.success
        ? `[Sleight of Hand] Executed deft sleight of hand unnoticed (total ${liftRes.check.totalRoll} vs DC ${SLEIGHT_OF_HAND_PICKPOCKET_DC}).`
        : `[Sleight of Hand] Fumbled attempt (total ${liftRes.check.totalRoll} vs DC ${SLEIGHT_OF_HAND_PICKPOCKET_DC}).`
  });
  return {
    state: dt.state,
    success: liftRes.check.success && !spotted,
    checkTotal: liftRes.check.totalRoll,
    dc: SLEIGHT_OF_HAND_PICKPOCKET_DC,
    turnsElapsed: 1,
    spotted
  };
}

/**
 * Resolves D&D 3.5e **Survival** foraging or tracking (PHB p. 83):
 * foraging DC 10 (+5 inhospitable, +10 barren) provides food & water for `1 + floor(margin / 2)` creatures
 * and restores satiation via `executeDowntimeActivity`.
 */
export function resolveSurvivalForageOrTrack(
  state: GameState,
  actorId: EntityId,
  options: {
    readonly mode?: 'forage' | 'track' | undefined;
    readonly environment?: SurvivalEnvironmentTier | undefined;
    readonly trackDc?: number | undefined;
    readonly forcedD20?: number | undefined;
  } = {}
): LivingWorldSkillResult & { readonly creaturesSustained: number } {
  const mode = options.mode ?? 'forage';
  const env = options.environment ?? 'normal';
  const dc =
    mode === 'track'
      ? (options.trackDc ?? SURVIVAL_TRACK_BASE_DC)
      : SURVIVAL_FORAGE_BASE_DC + SURVIVAL_FORAGE_MODIFIER_BY_ENV[env];
  const res = resolveActorSkillCheckWithReactions(
    state,
    actorId,
    'survival',
    dc,
    'roll',
    ['skill:survival'],
    options.forcedD20
  );
  const margin = Math.max(0, res.check.totalRoll - dc);
  const creaturesSustained =
    res.check.success && mode === 'forage' ? 1 + dndFloor(margin / SURVIVAL_FORAGE_MARGIN_DIVISOR) : 0;
  const turnsElapsed = mode === 'forage' ? TURNS_PER_HOUR : 1;
  const dt = executeDowntimeActivity(res.state, {
    actorId,
    turnsElapsed,
    ...(creaturesSustained > 0 ? { satiationDelta: DAILY_RATION_SATIATION } : {}),
    logMessage:
      mode === 'forage'
        ? `[Survival] Foraged food/water for ${creaturesSustained} creature(s) in ${env} terrain (check ${res.check.totalRoll} vs DC ${dc}).`
        : `[Survival] Track check ${res.check.success ? 'succeeded' : 'failed'} (${res.check.totalRoll} vs DC ${dc}).`
  });
  return {
    state: dt.state,
    success: res.check.success,
    checkTotal: res.check.totalRoll,
    dc,
    turnsElapsed: dt.turnsAdvanced,
    creaturesSustained
  };
}
