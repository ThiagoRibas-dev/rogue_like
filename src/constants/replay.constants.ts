/** LocalStorage key used to store the list of deterministically recorded replays. */
export const REPLAY_STORAGE_KEY = 'roguelike_replays';

/** Maximum number of replays to keep in the rolling local history. */
export const MAX_REPLAY_HISTORY = 5;

/** Deterministic replay format/engine build fingerprint stamped onto recorded replays. */
export const CURRENT_REPLAY_BUILD_FINGERPRINT = 'roguelike-replay-v1';
