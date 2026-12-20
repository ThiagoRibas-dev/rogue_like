/**
 * @file Leaf SPOC registry resolving `DeityDefinition` records across `campaign.deities` overrides
 * and active Cartridge `RulesetContract.resolveDeityDefinition?` / `resolveAllDeities?` hooks (`M223`).
 * Kept as a dedicated leaf module under `src/systems/religion/` to prevent cycles with `religion.system.ts`
 * and `clergy_rites.ts`.
 */

import { getActiveRuleset, getRuleset } from '../../rulesets/registry.ts';
import type { CampaignData } from '../../types/campaign.types.ts';
import type { DeityDefinition } from '../../types/campaign/social.ts';
import type { GameState } from '../../types/game-state.types.ts';

/**
 * Resolves a single `DeityDefinition` by ID from `state.campaign.deities`, falling back to the
 * active ruleset's `resolveDeityDefinition?` hook (`Rule #23`).
 */
export function resolveDeityDefinition(
  state: Readonly<GameState>,
  deityId: string | undefined
): DeityDefinition | undefined {
  if (!deityId) return undefined;
  const campaignDeity = state.campaign?.deities?.[deityId];
  if (campaignDeity) return campaignDeity;
  return getActiveRuleset(state as GameState)?.resolveDeityDefinition?.(state, deityId);
}

/**
 * Returns a merged deity registry combining ruleset-authored deities with campaign overrides
 * (campaign entries win on ID collisions).
 */
export function resolveMergedDeitiesForCampaign(
  campaign: Readonly<CampaignData>
): Readonly<Record<string, DeityDefinition>> {
  const ruleset = getRuleset(campaign.manifest.rulesetId);
  const rulesetDeities = ruleset?.resolveAllDeities?.(campaign) ?? {};
  return {
    ...rulesetDeities,
    ...(campaign.deities ?? {})
  };
}

/**
 * Returns all deities active in the current `GameState`, merging ruleset-authored deities
 * with campaign-level overrides.
 */
export function resolveAllDeities(state: Readonly<GameState>): Readonly<Record<string, DeityDefinition>> {
  if (!state.campaign) return {};
  return resolveMergedDeitiesForCampaign(state.campaign);
}
