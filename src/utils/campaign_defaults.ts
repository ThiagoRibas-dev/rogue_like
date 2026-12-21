/**
 * @file Pure helpers that derive sensible default tile IDs, actor template IDs,
 * and asset base paths directly from a live `CampaignData` document.
 */

import type { CampaignData } from '../types/campaign.types.ts';

/** Resolved fallback identifiers derived dynamically from a campaign document. */
export interface CampaignDefaults {
  readonly walkableTileId: string | undefined;
  readonly wallTileId: string | undefined;
  readonly playerTemplateId: string | undefined;
  readonly hostileTemplateId: string | undefined;
  readonly assetBasePath: string;
}

const PREFERRED_FLOOR_KEYWORDS: ReadonlyArray<string> = ['floor', 'ground', 'stone', 'dirt', 'grass', 'deck', 'road'];
const PREFERRED_PLAYER_TAGS: ReadonlyArray<string> = ['player', 'protagonist', 'hero'];
const HOSTILE_DIRECTOR_ROLE_TAG = 'protein';

/**
 * Resolves the campaign asset directory base path for display/sprite loading.
 *
 * @param doc Active campaign document.
 * @returns Normalized base URL path pointing at `data/campaigns/<id>`.
 */
export function resolveCampaignAssetBasePath(doc: Readonly<CampaignData>): string {
  const rawBase = (import.meta.env?.BASE_URL as string | undefined) ?? '/';
  const normalizedBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
  const folderId = doc.manifest?.id?.trim() || doc.manifest?.baseCampaignId?.trim() || 'default';
  return `${normalizedBase}data/campaigns/${folderId}`;
}

function resolveDefaultTiles(tiles: CampaignData['tiles']): {
  readonly walkableTileId: string | undefined;
  readonly wallTileId: string | undefined;
} {
  const entries = Object.entries(tiles ?? {});
  if (entries.length === 0) {
    return { walkableTileId: undefined, wallTileId: undefined };
  }

  let firstWalkableId: string | undefined;
  let preferredWalkableId: string | undefined;
  let firstWallId: string | undefined;

  for (const [id, tile] of entries) {
    const isWalkable = tile?.walkable !== false;
    if (isWalkable) {
      if (firstWalkableId === undefined) firstWalkableId = id;
      const lowerId = id.toLowerCase();
      if (preferredWalkableId === undefined && PREFERRED_FLOOR_KEYWORDS.some((kw) => lowerId.includes(kw))) {
        preferredWalkableId = id;
      }
    } else if (firstWallId === undefined) {
      firstWallId = id;
    }
  }

  return {
    walkableTileId: preferredWalkableId ?? firstWalkableId ?? entries[0]?.[0],
    wallTileId: firstWallId
  };
}

function hasAnyTag(tags: ReadonlyArray<string> | undefined, candidates: ReadonlyArray<string>): boolean {
  if (!tags || tags.length === 0) return false;
  return tags.some((tag) => candidates.includes(tag.toLowerCase()));
}

function isActorEntity(entity: CampaignData['entities'][string] | undefined): boolean {
  if (!entity) return false;
  if (entity.isActor === true) return true;
  if (entity.isActor === false) return false;
  return entity.fighter !== undefined || entity.ai !== undefined;
}

function isFactionHostile(
  doc: Readonly<CampaignData>,
  factionA: string | undefined,
  factionB: string | undefined
): boolean {
  if (!factionA || !factionB || factionA === factionB) return false;
  const relation = doc.factions?.[factionA]?.[factionB] ?? doc.factions?.[factionB]?.[factionA];
  return relation === 'hostile';
}

function resolveDefaultActors(doc: Readonly<CampaignData>): {
  readonly playerTemplateId: string | undefined;
  readonly hostileTemplateId: string | undefined;
} {
  const entities = Object.entries(doc.entities ?? {});
  const actorEntries = entities.filter(([, entity]) => isActorEntity(entity));
  const pool = actorEntries.length > 0 ? actorEntries : entities;

  if (pool.length === 0) {
    return { playerTemplateId: undefined, hostileTemplateId: undefined };
  }

  const playerEntry =
    pool.find(([id]) => id === 'player') ??
    pool.find(([, e]) => e.faction === 'player') ??
    pool.find(([, e]) => hasAnyTag(e.tags, PREFERRED_PLAYER_TAGS)) ??
    pool.find(([, e]) => !hasAnyTag(e.roleTags, [HOSTILE_DIRECTOR_ROLE_TAG]) && !hasAnyTag(e.tags, ['hostile'])) ??
    pool[0];

  const playerTemplateId = playerEntry?.[0];
  const playerFactionId = playerEntry?.[1]?.faction ?? 'player';

  const nonPlayerPool = pool.filter(([id]) => id !== playerTemplateId);
  const hostileEntry =
    nonPlayerPool.find(([, e]) => isFactionHostile(doc, playerFactionId, e.faction)) ??
    nonPlayerPool.find(([, e]) => hasAnyTag(e.roleTags, [HOSTILE_DIRECTOR_ROLE_TAG])) ??
    nonPlayerPool.find(([, e]) => hasAnyTag(e.tags, ['hostile', 'enemy', 'monster'])) ??
    nonPlayerPool[0];

  return {
    playerTemplateId,
    hostileTemplateId: hostileEntry?.[0]
  };
}

/**
 * Resolves default walkable/wall tile IDs, player/hostile entity template IDs, and
 * asset base path directly from the live `CampaignData` without hardcoded IDs like `'floor'` or `'orc'`.
 *
 * @param doc Active campaign document.
 * @returns Deterministically resolved `CampaignDefaults`.
 */
export function resolveCampaignDefaults(doc: Readonly<CampaignData>): CampaignDefaults {
  const { walkableTileId, wallTileId } = resolveDefaultTiles(doc.tiles);
  const { playerTemplateId, hostileTemplateId } = resolveDefaultActors(doc);

  return {
    walkableTileId,
    wallTileId,
    playerTemplateId,
    hostileTemplateId,
    assetBasePath: resolveCampaignAssetBasePath(doc)
  };
}
