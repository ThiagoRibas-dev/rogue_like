import { CURRENT_SAVE_SCHEMA_VERSION, MIN_SUPPORTED_SAVE_SCHEMA_VERSION } from '../constants/save.constants.ts';

/**
 * Thrown when attempting to deserialize, rehydrate, or load a save, streaming-world envelope,
 * or archive payload whose schema version is missing, outdated, or newer than supported.
 */
export class IncompatibleSaveVersionError extends Error {
  public readonly foundVersion: number;
  public readonly expectedVersion: number;
  public readonly schemaKind: string;

  constructor(
    foundVersion: number,
    expectedVersion: number = CURRENT_SAVE_SCHEMA_VERSION,
    minSupportedVersion: number = MIN_SUPPORTED_SAVE_SCHEMA_VERSION,
    schemaKind = 'save'
  ) {
    super(
      `Incompatible ${schemaKind} schema version v${foundVersion}; expected v${expectedVersion} (minimum supported: v${minSupportedVersion}).`
    );
    this.name = 'IncompatibleSaveVersionError';
    this.foundVersion = foundVersion;
    this.expectedVersion = expectedVersion;
    this.schemaKind = schemaKind;
  }
}

/**
 * Thrown when a persisted ECS component fails strict schema or campaign-vocabulary validation on load (`M219`).
 */
export class InvalidPersistedComponentError extends Error {
  public readonly componentType: string;
  public readonly entityId: number;

  constructor(componentType: string, entityId: number, details: string) {
    super(`Persisted ${componentType} on entity ${entityId} failed schema validation: ${details}`);
    this.name = 'InvalidPersistedComponentError';
    this.componentType = componentType;
    this.entityId = entityId;
  }
}

/**
 * Thrown when `continueGame` is invoked while no loadable saved game exists.
 */
export class NoLoadableSaveError extends Error {
  constructor(message = 'No saved game found. Start a new game to create a save.') {
    super(message);
    this.name = 'NoLoadableSaveError';
  }
}
