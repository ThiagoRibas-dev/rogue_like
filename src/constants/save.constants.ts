/** Current version of the `SerializedGameState` persistence schema. Bump whenever serialized shapes change. */
export const CURRENT_SAVE_SCHEMA_VERSION = 5 as const;

/** Minimum `SerializedGameState.saveSchemaVersion` accepted by the loader; older saves are cleanly rejected. */
export const MIN_SUPPORTED_SAVE_SCHEMA_VERSION = 5 as const;

/** Current version of the `DeceasedActorArchiveRecord` persistence schema. */
export const CURRENT_ARCHIVE_SCHEMA_VERSION = 1 as const;

/** Minimum `DeceasedActorArchiveRecord.archiveSchemaVersion` accepted by restore/deserialize paths. */
export const MIN_SUPPORTED_ARCHIVE_SCHEMA_VERSION = 1 as const;

/** Maximum recommended serialized JSON save payload size in bytes (5 MB localStorage budget guardrail). */
export const MAX_SAVE_SIZE_BYTES = 5 * 1024 * 1024;

/** Ratio of `MAX_SAVE_SIZE_BYTES` above which save persistence emits a proactive size warning. */
export const SAVE_SIZE_WARN_RATIO = 0.8;
