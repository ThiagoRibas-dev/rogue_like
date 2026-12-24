import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_RULE_KEY } from '../constants/protocol_keys.constants.ts';
import { aggregateProgressionChassis, resolveEffectiveDomainLevel } from '../progression.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35MagicItemCasterClassOverride } from '../types/system/effect_system.types.ts';
import { resolveMagicItemActivation } from './weapon_scaling.ts';

function isMagicItemCasterClassOverride(value: unknown): value is DnD35MagicItemCasterClassOverride {
  return (
    typeof value === 'object' &&
    value !== null &&
    'classId' in value &&
    typeof (value as { classId?: unknown }).classId === 'string'
  );
}

/**
 * Evaluates actor-level spell-trigger and spell-completion magic item activation (DMG p. 213),
 * checking the actor's live `spellbooksByClass` as well as declarative `magic_item_effective_caster_class`
 * `RuleOverride`s (e.g., Magic domain granting Wizard scroll/wand equivalence at half domain level, min 1).
 *
 * @param state Current immutable `GameState`.
 * @param actorId Actor attempting to activate the magic item.
 * @param spellId Spell stored on the item.
 * @param activationType Canonical DMG item activation mode.
 * @param options Optional item caster level override and deterministic UMD/CL d20 roll.
 * @returns Activation result with DC, check total, and failure reason if unsuccessful.
 */
export function resolveActorMagicItemActivation(
  state: GameState,
  actorId: EntityId,
  spellId: string,
  activationType: 'use_activated' | 'command_word' | 'spell_completion' | 'spell_trigger',
  options?: {
    readonly scrollCasterLevel?: number | undefined;
    readonly forcedUmdRoll?: number | undefined;
  }
): {
  readonly activated: boolean;
  readonly dc?: number | undefined;
  readonly checkTotal?: number | undefined;
  readonly failureReason?: string | undefined;
  readonly effectiveCasterLevel?: number | undefined;
  readonly userHasSpellOnList: boolean;
} {
  const sysContent = getDnD35SystemContent(state.campaign);
  const spell = sysContent?.spells?.[spellId];
  const dag = evaluateDnD35eEntityDAG(state, actorId);

  let userHasSpellOnList = false;
  let effectiveUserCl = 0;

  if (dag && spell) {
    for (const [classId, book] of Object.entries(dag.dndData.spellbooksByClass ?? {})) {
      if (spell.levelByClass[classId] !== undefined) {
        userHasSpellOnList = true;
        effectiveUserCl = Math.max(effectiveUserCl, book.effectiveCasterLevel);
      }
    }

    const totalActorLevel = Math.max(1, aggregateProgressionChassis(dag.dndData.tracks, 0).totalHD);
    for (const override of dag.ruleOverrides ?? []) {
      if (override.ruleKey !== DND35E_RULE_KEY.MagicItemEffectiveCasterClass) continue;
      if (!isMagicItemCasterClassOverride(override.value)) continue;
      const casterClassOverride = override.value;
      if (spell.levelByClass[casterClassOverride.classId] === undefined) continue;

      const levelSource =
        casterClassOverride.levelSource ??
        (casterClassOverride.sourceClassId !== undefined ? 'class_level' : 'character_level');
      let sourceLevel: number;
      if (levelSource === 'domain_level') {
        sourceLevel = resolveEffectiveDomainLevel(dag.dndData, sysContent, {
          ...(casterClassOverride.domainId !== undefined ? { domainId: casterClassOverride.domainId } : {}),
          ruleOverrides: dag.ruleOverrides
        });
      } else if (levelSource === 'class_level' && casterClassOverride.sourceClassId !== undefined) {
        const sourceClassId = casterClassOverride.sourceClassId;
        sourceLevel = dag.dndData.tracks
          .filter((t) => t.trackId === sourceClassId)
          .reduce((sum, t) => sum + t.levels, 0);
        if (sourceLevel <= 0) continue;
      } else {
        sourceLevel = totalActorLevel;
      }

      const divisor = casterClassOverride.levelDivisor ?? 1;
      const minLevel = casterClassOverride.minLevel ?? 1;
      const grantedCl = Math.max(minLevel, Math.floor(sourceLevel / divisor));
      userHasSpellOnList = true;
      effectiveUserCl = Math.max(effectiveUserCl, grantedCl);
    }
  }

  const resolvedSpellLevel = spell?.level ?? 1;
  const umdMod = dag?.resolvedSkills['use_magic_device']?.totalModifier ?? 0;
  const baseRes = resolveMagicItemActivation(activationType, userHasSpellOnList, {
    userUmdModifier: umdMod,
    spellLevel: resolvedSpellLevel,
    casterLevel: effectiveUserCl > 0 ? effectiveUserCl : 1,
    ...(options?.scrollCasterLevel !== undefined ? { scrollCasterLevel: options.scrollCasterLevel } : {}),
    ...(options?.forcedUmdRoll !== undefined ? { forcedUmdRoll: options.forcedUmdRoll } : {})
  });

  return {
    ...baseRes,
    ...(effectiveUserCl > 0 ? { effectiveCasterLevel: effectiveUserCl } : {}),
    userHasSpellOnList
  };
}
