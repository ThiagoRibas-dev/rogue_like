import type { EntityId } from './game-state.types.ts';

/** Optional faction/opinion/bond/tag recipient filter applied during knowledge & rumor propagation. */
export interface KnowledgeRecipientFilter {
  readonly factionIds?: ReadonlyArray<string> | undefined;
  readonly requiredTags?: ReadonlyArray<string> | undefined;
  readonly excludedTags?: ReadonlyArray<string> | undefined;
  readonly minOpinion?: number | undefined;
  readonly bondKindsAny?: ReadonlyArray<string> | undefined;
  readonly excludeEntityIds?: ReadonlyArray<EntityId> | undefined;
}

/**
 * A pending knowledge propagation item waiting for its delay to expire.
 * Stored on GameState.pendingKnowledge.
 */
export interface PendingKnowledgePropagation {
  readonly ruleId: string;
  readonly knowledgeItem: {
    readonly id: string;
    readonly type: 'rumor' | 'location' | 'weakness' | 'secret';
    readonly description: string;
    readonly tags: ReadonlyArray<string>;
  };
  /** The area where the event occurred (for proximity filtering). */
  readonly sourceAreaId: string;
  /** Remaining ticks before this knowledge is distributed. */
  readonly remainingDelay: number;
  /** The areas that have already received this knowledge. */
  readonly deliveredAreas: ReadonlyArray<string>;
  /** Optional relationship/faction recipient gating filter. */
  readonly recipientFilter?: KnowledgeRecipientFilter | undefined;
}

/** Represents a rumor that is currently in propagation delay, waiting to be delivered to other areas/NPCs. */
export interface PendingRumorPropagation {
  readonly ruleId: string;
  readonly rumorItem: {
    readonly id: string;
    readonly text: string;
    readonly persistent?: boolean | undefined;
    readonly sourceEventId?: string | undefined;
    readonly secretId?: string | undefined;
    readonly deedTags?: ReadonlyArray<string> | undefined;
  };
  readonly sourceAreaId: string;
  readonly remainingDelay: number;
  readonly deliveredAreas: ReadonlyArray<string>;
  readonly recipientFilter?: KnowledgeRecipientFilter | undefined;
}
