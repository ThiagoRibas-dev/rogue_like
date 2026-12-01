/** Current version of the `SerializedGameState` persistence schema. Bump whenever serialized shapes change. */
export const CURRENT_SAVE_SCHEMA_VERSION = 1 as const;

/** Maximum recommended serialized JSON save payload size in bytes (5 MB localStorage budget guardrail). */
export const MAX_SAVE_SIZE_BYTES = 5 * 1024 * 1024;

/** Ratio of `MAX_SAVE_SIZE_BYTES` above which save persistence emits a proactive size warning. */
export const SAVE_SIZE_WARN_RATIO = 0.8;
