import {
  CURRENT_REPLAY_BUILD_FINGERPRINT,
  MAX_REPLAY_HISTORY,
  REPLAY_STORAGE_KEY
} from '../constants/replay.constants.ts';
import type { Intent } from '../types/intents/intent.union.ts';
import { loadInputQueue } from './input_queue.ts';
import { initRNG } from './rng.ts';
import { unlockEngine } from './scheduler.ts';

export { CURRENT_REPLAY_BUILD_FINGERPRINT };

/** Serialized deterministic replay recording payload. */
export interface ReplayData {
  readonly campaignId: string;
  readonly seed: number;
  readonly intents: ReadonlyArray<Intent>;
  readonly date: string;
  readonly buildFingerprint?: string | undefined;
}

/** Structured outcome returned by `playReplay` and exposed via `getLastReplayPlaybackResult`. */
export interface ReplayPlaybackResult {
  readonly status: 'completed' | 'failed';
  readonly error?: string | undefined;
}

let activeReplay: { campaignId: string; seed: number; intents: Intent[] } | null = null;
let isPlayingReplay = false;
let lastReplayPlaybackResult: ReplayPlaybackResult = {
  status: 'failed',
  error: 'No replay playback has run yet.'
};

/**
 * Checks if the engine is currently playing back a replay.
 */
export function getIsPlayingReplay(): boolean {
  return isPlayingReplay;
}

/**
 * Returns the most recent `playReplay` playback outcome (`completed` or `failed`).
 */
export function getLastReplayPlaybackResult(): ReplayPlaybackResult {
  return lastReplayPlaybackResult;
}

/**
 * Starts recording a new replay session.
 */
export function startRecording(campaignId: string, seed: number): void {
  activeReplay = {
    campaignId,
    seed,
    intents: []
  };
  console.log(`[Replay] Started recording campaign: ${campaignId} with seed: ${seed}`);
}

/**
 * Appends a player intent to the active replay log.
 */
export function recordIntent(intent: Intent): void {
  if (!activeReplay || isPlayingReplay) return;
  activeReplay.intents.push(intent);
}

/**
 * Gets the current active replay data stamped with `CURRENT_REPLAY_BUILD_FINGERPRINT`.
 */
export function getActiveReplay(): ReplayData | null {
  if (!activeReplay) return null;
  return {
    ...activeReplay,
    date: new Date().toISOString(),
    buildFingerprint: CURRENT_REPLAY_BUILD_FINGERPRINT
  };
}

/**
 * Saves the current active replay session to the rolling localStorage history.
 */
export function saveCurrentReplay(): void {
  if (!activeReplay || activeReplay.intents.length === 0) return;

  const newReplay: ReplayData = {
    ...activeReplay,
    date: new Date().toISOString(),
    buildFingerprint: CURRENT_REPLAY_BUILD_FINGERPRINT
  };

  try {
    const raw = localStorage.getItem(REPLAY_STORAGE_KEY);
    const list: ReplayData[] = raw ? JSON.parse(raw) : [];

    // Add to the front of the list, limit to MAX_REPLAY_HISTORY
    list.unshift(newReplay);
    if (list.length > MAX_REPLAY_HISTORY) {
      list.pop();
    }

    localStorage.setItem(REPLAY_STORAGE_KEY, JSON.stringify(list));
    console.log(`[Replay] Successfully saved current replay. Total recorded intents: ${newReplay.intents.length}`);
  } catch (e) {
    console.error('[Replay] Failed to save replay to localStorage:', e);
  }
}

/**
 * Retrieves the rolling list of saved replays.
 */
export function getSavedReplays(): ReadonlyArray<ReplayData> {
  try {
    const raw = localStorage.getItem(REPLAY_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    console.error('[Replay] Failed to read saved replays:', e);
    return [];
  }
}

/**
 * Replays a recorded gameplay session deterministically using a start callback,
 * rejecting recordings whose `buildFingerprint` mismatches `CURRENT_REPLAY_BUILD_FINGERPRINT`.
 */
export async function playReplay(
  replay: ReplayData,
  startNewGameCallback: (campaignId: string, seed: number) => Promise<void>
): Promise<ReplayPlaybackResult> {
  if (!replay.buildFingerprint || replay.buildFingerprint !== CURRENT_REPLAY_BUILD_FINGERPRINT) {
    const errMsg = `Replay build fingerprint mismatch: expected "${CURRENT_REPLAY_BUILD_FINGERPRINT}", received "${replay.buildFingerprint ?? 'none'}".`;
    console.error(`[Replay] ${errMsg}`);
    lastReplayPlaybackResult = { status: 'failed', error: errMsg };
    return lastReplayPlaybackResult;
  }

  console.log(`[Replay] Starting playback for campaign: ${replay.campaignId} with ${replay.intents.length} intents...`);
  isPlayingReplay = true;

  try {
    // 1. Set seed
    initRNG(replay.seed);

    // 2. Launch startNewGame using the injected seed
    await startNewGameCallback(replay.campaignId, replay.seed);

    // 3. Queue all recorded intents and unlock the engine
    loadInputQueue(replay.intents);

    console.log(`[Replay] Injected ${replay.intents.length} intents into inputQueue. Unlocking engine...`);
    unlockEngine();
    lastReplayPlaybackResult = { status: 'completed' };
    return lastReplayPlaybackResult;
  } catch (e) {
    const errMsg = e instanceof Error ? e.message : String(e);
    console.error('[Replay] Playback failed:', e);
    lastReplayPlaybackResult = { status: 'failed', error: errMsg };
    return lastReplayPlaybackResult;
  } finally {
    isPlayingReplay = false;
  }
}
