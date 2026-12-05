import { getComponent } from '../../core/ecs/ecs_core.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import type { DeedReactionRule } from '../../types/campaign/social.ts';
import {
  ComponentType,
  type FactionComponent,
  type ReligionComponent,
  type TagsComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';

/** Aggregated signed mechanical and narrative outcomes from matching a set of `DeedReactionRule`s. */
export interface DeedReactionAggregate {
  readonly matchedRules: ReadonlyArray<DeedReactionRule>;
  readonly opinionDelta: number;
  readonly standingDelta: number;
  readonly fameDelta: number;
  readonly infamyDelta: number;
  readonly favorDelta: number;
  readonly penanceAdded: number;
  readonly axisDeltas: Readonly<Record<string, number>>;
  readonly addsPersonalGrudge: boolean;
  readonly whisperTexts: ReadonlyArray<string>;
  readonly barkTexts: ReadonlyArray<string>;
}

/**
 * Projects Layer A semantic target tags for an evaluated deed (`faction:<id>`, `deity:<id>`,
 * Console `TagsComponent`, and optional ruleset `projectActorSemanticTags` such as `type:undead` or `alignment:le`).
 */
export function projectDeedTargetTags(
  state: Readonly<GameState>,
  targetEntityId?: EntityId,
  targetFactionId?: string
): ReadonlyArray<string> {
  const tags = new Set<string>();
  if (targetFactionId) {
    tags.add(`faction:${targetFactionId}`);
  }
  if (targetEntityId === undefined) {
    return Array.from(tags);
  }

  const faction = getComponent(state, targetEntityId, ComponentType.Faction) as FactionComponent | undefined;
  if (faction?.factionId) {
    tags.add(`faction:${faction.factionId}`);
  }

  const religion = getComponent(state, targetEntityId, ComponentType.Religion) as ReligionComponent | undefined;
  if (religion?.deityOrPatronId) {
    tags.add(`deity:${religion.deityOrPatronId}`);
  }

  const tagsComp = getComponent(state, targetEntityId, ComponentType.Tags) as TagsComponent | undefined;
  for (const tag of tagsComp?.tags ?? []) {
    tags.add(tag);
  }

  const cartridgeTags = getActiveRuleset(state as GameState).projectActorSemanticTags?.(state, targetEntityId) ?? [];
  for (const tag of cartridgeTags) {
    tags.add(tag);
  }

  return Array.from(tags);
}

/**
 * Checks whether a single `DeedReactionRule` matches the given deed, effect, and target tag sets.
 */
export function matchesDeedReactionRule(
  rule: DeedReactionRule,
  deedTags: ReadonlyArray<string>,
  effectTags: ReadonlyArray<string> = [],
  targetTags: ReadonlyArray<string> = []
): boolean {
  const hasAnyPositiveFilter =
    rule.deedTagsAny.length > 0 ||
    rule.deedTagsAll.length > 0 ||
    rule.effectTagsAny.length > 0 ||
    rule.targetTagsAny.length > 0 ||
    rule.targetTagsAll.length > 0;
  if (!hasAnyPositiveFilter) {
    return false;
  }

  const deedSet = new Set<string>();
  for (const dt of deedTags) {
    deedSet.add(dt);
    if (dt.startsWith('act:')) {
      deedSet.add(dt.slice(4));
    } else {
      deedSet.add(`act:${dt}`);
    }
  }
  const effectSet = new Set(effectTags);
  const targetSet = new Set(targetTags);

  if (rule.deedTagsAny.length > 0 && !rule.deedTagsAny.some((tag) => deedSet.has(tag))) {
    return false;
  }
  if (rule.deedTagsAll.length > 0 && !rule.deedTagsAll.every((tag) => deedSet.has(tag))) {
    return false;
  }
  if (rule.effectTagsAny.length > 0 && !rule.effectTagsAny.some((tag) => effectSet.has(tag))) {
    return false;
  }
  if (rule.targetTagsAny.length > 0 && !rule.targetTagsAny.some((tag) => targetSet.has(tag))) {
    return false;
  }
  if (rule.targetTagsAll.length > 0 && !rule.targetTagsAll.every((tag) => targetSet.has(tag))) {
    return false;
  }
  if (rule.targetTagsNone.length > 0 && rule.targetTagsNone.some((tag) => targetSet.has(tag))) {
    return false;
  }

  return true;
}

/**
 * Canonical Tier 1 SPOC evaluating an array of `DeedReactionRule`s across NPCs, LawProfiles/Factions, or Deities.
 */
export function evaluateDeedReactionRules(
  rules: ReadonlyArray<DeedReactionRule>,
  deedTags: ReadonlyArray<string>,
  effectTags: ReadonlyArray<string> = [],
  targetTags: ReadonlyArray<string> = []
): DeedReactionAggregate {
  const matchedRules: DeedReactionRule[] = [];
  let opinionDelta = 0;
  let standingDelta = 0;
  let fameDelta = 0;
  let infamyDelta = 0;
  let favorDelta = 0;
  let penanceAdded = 0;
  let addsPersonalGrudge = false;
  const axisDeltas: Record<string, number> = {};
  const whisperTexts: string[] = [];
  const barkTexts: string[] = [];

  for (const rule of rules) {
    if (!matchesDeedReactionRule(rule, deedTags, effectTags, targetTags)) {
      continue;
    }
    matchedRules.push(rule);
    opinionDelta += rule.opinionDelta;
    standingDelta += rule.standingDelta;
    fameDelta += rule.fameDelta;
    infamyDelta += rule.infamyDelta;
    favorDelta += rule.favorDelta;
    penanceAdded += rule.penanceAdded;
    if (rule.addsPersonalGrudge) {
      addsPersonalGrudge = true;
    }
    if (rule.axisDeltas) {
      for (const [axis, delta] of Object.entries(rule.axisDeltas)) {
        axisDeltas[axis] = (axisDeltas[axis] ?? 0) + delta;
      }
    }
    if (rule.whisperText) {
      whisperTexts.push(rule.whisperText);
    }
    if (rule.barkText) {
      barkTexts.push(rule.barkText);
    }
  }

  return {
    matchedRules,
    opinionDelta,
    standingDelta,
    fameDelta,
    infamyDelta,
    favorDelta,
    penanceAdded,
    axisDeltas,
    addsPersonalGrudge,
    whisperTexts,
    barkTexts
  };
}
