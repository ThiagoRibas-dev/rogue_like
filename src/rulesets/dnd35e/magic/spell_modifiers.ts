import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { appendSourcePath } from '../modifiers/provenance.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import type { StatModifier } from '../types/dnd35e.types.ts';
import type { DnD35SpellDefinition, DnD35SpellEffectUnit } from '../types/system/spell_system.types.ts';
import type { MetamagicSpellModifiers } from './metamagic_dispel.ts';
import { projectSpellEffectTags } from './spell_effects.ts';

const SUMMONED_CREATURE_STAT_PREFIX = 'summoned_creature:';

/**
 * Canonical Tier 2 SPOC evaluating level modifiers matching `targetStats`, honoring
 * `capByActorMetric === 'total_hd'` so bonuses such as *Practiced Spellcaster* and
 * *Practiced Manifester* cannot raise `baseLevel` above `totalHd`.
 */
export function resolveHdCappedLevelBonus(params: {
  readonly baseLevel: number;
  readonly totalHd?: number | undefined;
  readonly modifiers: ReadonlyArray<StatModifier>;
  readonly targetStats: ReadonlyArray<string>;
  readonly selfTags?: ReadonlyArray<string> | undefined;
  readonly targetTags?: ReadonlyArray<string> | undefined;
  readonly effectTags?: ReadonlyArray<string> | undefined;
}): number {
  const matching = params.modifiers.filter((m) => params.targetStats.includes(m.targetStat));
  if (matching.length === 0) return params.baseLevel;
  const queryCtx = {
    selfTags: params.selfTags,
    targetTags: params.targetTags,
    effectTags: params.effectTags
  };
  const hdCappedMods = matching.filter((m) => m.capByActorMetric === 'total_hd');
  const uncappedMods = matching.filter((m) => m.capByActorMetric !== 'total_hd');
  const cappedBonus = hdCappedMods.length > 0 ? resolveTypedModifiers(hdCappedMods, queryCtx) : 0;
  const afterCapped =
    params.totalHd !== undefined && cappedBonus > 0
      ? Math.max(params.baseLevel, Math.min(params.totalHd, params.baseLevel + cappedBonus))
      : params.baseLevel + cappedBonus;
  const uncappedBonus = uncappedMods.length > 0 ? resolveTypedModifiers(uncappedMods, queryCtx) : 0;
  return afterCapped + uncappedBonus;
}

/**
 * Canonical Tier 2 SPOC summing DAG `caster_level_check_vs_sr` (and optional
 * `manifester_level_check_vs_pr`) penetration modifiers for Spell/Power Resistance checks.
 */
export function resolveResistancePenetrationModifierBonus(params: {
  readonly modifiers: ReadonlyArray<StatModifier>;
  readonly selfTags: ReadonlyArray<string>;
  readonly targetTags?: ReadonlyArray<string> | undefined;
  readonly effectTags?: ReadonlyArray<string> | undefined;
  readonly includePsionicStat?: boolean | undefined;
}): number {
  const stats =
    params.includePsionicStat === true
      ? ['caster_level_check_vs_sr', 'manifester_level_check_vs_pr']
      : ['caster_level_check_vs_sr'];
  const penMods = params.modifiers.filter((m) => stats.includes(m.targetStat));
  if (penMods.length === 0) return 0;
  return resolveTypedModifiers(penMods, {
    selfTags: params.selfTags,
    ...(params.targetTags !== undefined ? { targetTags: params.targetTags } : {}),
    ...(params.effectTags !== undefined ? { effectTags: params.effectTags } : {})
  });
}

/**
 * Resolves the effective Caster Level for a spell by evaluating any `targetStat === 'caster_level'`
 * modifiers on the caster against the spell's projected `effectTags` (e.g. Good/Healing/Fire Domain +1 CL).
 *
 * @param spell The spell definition.
 * @param baseCasterLevel Caster's base class Caster Level.
 * @param casterModifiers Caster's active stat modifiers.
 * @param context Context for tag evaluation.
 * @returns Net effective Caster Level.
 */
export function resolveSpellEffectiveCasterLevel(
  spell: DnD35SpellDefinition,
  baseCasterLevel: number,
  casterModifiers: ReadonlyArray<StatModifier>,
  context?: {
    readonly casterSelfTags?: ReadonlyArray<string>;
    readonly targetTags?: ReadonlyArray<string>;
    readonly metamagic?: MetamagicSpellModifiers;
    readonly actorTotalHd?: number;
    readonly castingClassId?: string;
    readonly castingTradition?: 'arcane' | 'divine' | 'none' | undefined;
  }
): number {
  const baseEffectTags = projectSpellEffectTags(spell, context?.metamagic, {
    ...(context?.castingTradition !== undefined ? { castingTradition: context.castingTradition } : {})
  });
  const effectTags = context?.castingClassId
    ? [...baseEffectTags, `casting_class:${context.castingClassId}`]
    : baseEffectTags;
  return resolveHdCappedLevelBonus({
    baseLevel: baseCasterLevel,
    totalHd: context?.actorTotalHd,
    modifiers: casterModifiers,
    targetStats: ['caster_level'],
    selfTags: context?.casterSelfTags,
    targetTags: context?.targetTags,
    effectTags
  });
}

/**
 * Generically materializes `StatModifier`s projected onto summoned creatures by the caster's active
 * feats, domains, class features, or items (any caster modifier with `targetStat` prefixed by
 * `"summoned_creature:"` whose tag condition matches the spell's projected `effectTags`).
 *
 * @param spell The spell definition.
 * @param unit The `summon` effect unit.
 * @param casterModifiers Caster's active stat modifiers (e.g. from Augment Summoning).
 * @param castId Unique cast session instance ID.
 * @param context Context for tag evaluation.
 * @returns Instantiated modifiers for the summoned creature.
 */
export function materializeSummonedCreatureModifiers(
  spell: DnD35SpellDefinition,
  unit: DnD35SpellEffectUnit,
  casterModifiers: ReadonlyArray<StatModifier>,
  castId: string,
  context?: {
    readonly casterSelfTags?: ReadonlyArray<string>;
    readonly targetTags?: ReadonlyArray<string>;
    readonly metamagic?: MetamagicSpellModifiers;
  }
): ReadonlyArray<StatModifier> {
  if (unit.type !== 'summon') {
    return [];
  }
  const effectTags = projectSpellEffectTags(spell, context?.metamagic);
  const unitBasePath = appendSourcePath(`spell:${spell.id}:${castId}`, `unit:${unit.unitId}`);
  const result: StatModifier[] = [];

  for (const mod of casterModifiers) {
    if (!mod.targetStat.startsWith(SUMMONED_CREATURE_STAT_PREFIX)) continue;
    if (
      mod.condition &&
      !matchesEntityTagCondition(mod.condition, context?.targetTags, effectTags, context?.casterSelfTags)
    ) {
      continue;
    }
    const innerStat = mod.targetStat.slice(SUMMONED_CREATURE_STAT_PREFIX.length);
    const modLineage = mod.sourcePath ?? mod.sourceId;
    result.push({
      ...mod,
      targetStat: innerStat,
      sourcePath: appendSourcePath(unitBasePath, modLineage)
    });
  }

  return result;
}
