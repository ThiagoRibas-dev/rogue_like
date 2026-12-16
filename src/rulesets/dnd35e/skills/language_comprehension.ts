import {
  buildSpeakCreatureTypeTag,
  CONSOLE_LANG_TAG,
  CONSOLE_TRAIT_TAG
} from '../../../constants/protocol_keys.constants.ts';
import { getComponent } from '../../../core/ecs/ecs_core.ts';
import {
  DEFAULT_SHARED_LANGUAGE_ID,
  getActorKnownLanguages,
  getLanguageDisplayName
} from '../../../systems/language.system.ts';
import {
  ComponentType,
  type ActorComponent,
  type FighterComponent,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import type { LanguageComprehensionResult } from '../../../types/ruleset.types.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { collectActorGrantedLanguages } from '../combat/invariant_scaling.ts';
import { DND35E_TAG_PREFIX } from '../constants/protocol_keys.constants.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import { type DnD35SystemContent, getDnD35SystemContent } from '../types/dnd35e_system.types.ts';

function resolveTagComprehensionSourceName(
  state: Readonly<GameState>,
  listenerId: EntityId,
  requiredTag: string,
  fallbackLabel: string
): string {
  const statusComp = getComponent(state, listenerId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const matchingEffect = statusComp?.activeEffects.find(
    (effect) => effect.grantedTags?.includes(requiredTag) === true && effect.displayName !== undefined
  );
  if (matchingEffect?.displayName) {
    return matchingEffect.displayName;
  }
  return fallbackLabel;
}

const DEAD_COMMUNE_DEFAULT_TYPE = 'undead';

function formatCreatureTypeSpeechFallback(creatureType: string, sysContent: DnD35SystemContent | undefined): string {
  const ctDef = sysContent?.creatureTypes?.[creatureType];
  if (ctDef?.speechMagicFallbackLabel) {
    return ctDef.speechMagicFallbackLabel;
  }
  const typeName = ctDef?.name ?? `${creatureType.charAt(0).toUpperCase()}${creatureType.slice(1)}`;
  const plural = typeName.endsWith('s') ? `${typeName}es` : `${typeName}s`;
  return `Speak with ${plural}`;
}

/**
 * Evaluates whether `listenerId` can understand `speakerId` under D&D 3.5e rules:
 * - Animals, plants, vermin, oozes, and mindless/dead undead require declarative creature-type
 *   communication tags (`lang:speak_creature_type:<type>`) such as *Speak with Animals/Plants/Dead*.
 * - Spoken languages check `ActorComponent.languages`, `DnD35EntityData.languages`, and race/class/template
 *   granted languages (`collectActorGrantedLanguages`), plus Layer B spell/trait tags
 *   (`lang:speak_all` for *Tongues*, `lang:comprehend_all` for *Comprehend Languages*, or `trait:telepathy`).
 *
 * @param state Current readonly GameState.
 * @param listenerId Listening actor EntityId.
 * @param speakerId Speaking actor/object EntityId.
 * @param effectiveLanguageIds Explicit dialogue or actor language IDs resolved by Console.
 * @returns Structured comprehension evaluation result.
 */
export function evaluateDnD35eLanguageComprehension(
  state: Readonly<GameState>,
  listenerId: EntityId,
  speakerId: EntityId,
  effectiveLanguageIds: ReadonlyArray<string>
): LanguageComprehensionResult {
  const gameState = state as GameState;
  const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
  const listenerDag = evaluateDnD35eEntityDAG(gameState, listenerId);
  const speakerDag = evaluateDnD35eEntityDAG(gameState, speakerId);
  const listenerDnd = listenerDag?.dndData ?? getDnD35EntityData(gameState, listenerId);
  const speakerDnd = speakerDag?.dndData ?? getDnD35EntityData(gameState, speakerId);

  const listenerTags = listenerDag?.selfTags ?? [];
  const speakerTags = speakerDag?.selfTags ?? [];
  const listenerGrantedLanguages = collectActorGrantedLanguages(listenerDnd, sysContent);
  const speakerGrantedLanguages = collectActorGrantedLanguages(speakerDnd, sysContent);
  const speakerFighter = getComponent(state, speakerId, ComponentType.Fighter) as FighterComponent | undefined;
  const speakerType =
    speakerDnd.creatureType ??
    speakerTags.find((t) => t.startsWith(DND35E_TAG_PREFIX.Type))?.slice(DND35E_TAG_PREFIX.Type.length);

  const speakerTypeDef = speakerType !== undefined ? sysContent?.creatureTypes?.[speakerType] : undefined;

  // 1. Dead targets or mindless dead-commune creature types require Speak with Dead (`lang:speak_creature_type:<type>`)
  const isSpeakerDead = speakerFighter !== undefined && speakerFighter.hp <= 0;
  const isMindlessDeadCommune =
    speakerTypeDef?.requiresDeadCommuneWhenMindless === true && speakerDnd.abilityScores?.int?.base === null;
  if (isSpeakerDead || isMindlessDeadCommune) {
    const communeType = isMindlessDeadCommune && speakerType !== undefined ? speakerType : DEAD_COMMUNE_DEFAULT_TYPE;
    const langId = effectiveLanguageIds[0] ?? 'dead_speech';
    const speakDeadTag = buildSpeakCreatureTypeTag(communeType);
    const fallbackLabel = formatCreatureTypeSpeechFallback(communeType, sysContent);
    if (listenerTags.includes(speakDeadTag)) {
      return {
        understood: true,
        canSpeakBack: true,
        activeLanguageId: langId,
        comprehendedViaMagic: true,
        comprehensionReason: resolveTagComprehensionSourceName(state, listenerId, speakDeadTag, fallbackLabel)
      };
    }
    return {
      understood: false,
      canSpeakBack: false,
      activeLanguageId: langId,
      comprehensionReason: `Requires ${fallbackLabel} to commune with the dead.`
    };
  }

  // 2. Non-speaking creature types unless explicitly intelligent (INT >= 3) and permitted to speak when intelligent
  const speakerInt = speakerDnd.abilityScores?.int?.base ?? null;
  const isIntelligentNonHumanoid =
    speakerInt !== null && speakerInt >= 3 && speakerTypeDef?.nonVocalEvenWhenIntelligent !== true;
  const nonVocalLanguage = speakerTypeDef?.nonVocalSpeechChannel;
  if (speakerType !== undefined && nonVocalLanguage !== undefined && !isIntelligentNonHumanoid) {
    const requiredTag = buildSpeakCreatureTypeTag(speakerType);
    const langId = (effectiveLanguageIds[0] ?? nonVocalLanguage).trim().toLowerCase();
    const directListenerLangs = new Set([...getActorKnownLanguages(state, listenerId), ...listenerGrantedLanguages]);
    if (
      listenerTags.includes(requiredTag) ||
      listenerTags.includes(CONSOLE_TRAIT_TAG.Telepathy) ||
      directListenerLangs.has(langId) ||
      directListenerLangs.has(nonVocalLanguage)
    ) {
      const reason = listenerTags.includes(CONSOLE_TRAIT_TAG.Telepathy)
        ? resolveTagComprehensionSourceName(state, listenerId, CONSOLE_TRAIT_TAG.Telepathy, 'Telepathy')
        : resolveTagComprehensionSourceName(
            state,
            listenerId,
            requiredTag,
            formatCreatureTypeSpeechFallback(speakerType, sysContent)
          );
      return {
        understood: true,
        canSpeakBack: true,
        activeLanguageId: langId,
        comprehendedViaMagic: !directListenerLangs.has(langId) && !directListenerLangs.has(nonVocalLanguage),
        comprehensionReason: reason
      };
    }
    return {
      understood: false,
      canSpeakBack: false,
      activeLanguageId: langId,
      comprehensionReason: `You cannot converse with ${speakerType}s without magic.`
    };
  }

  // 3. Spoken language resolution
  const speakerActor = getComponent(state, speakerId, ComponentType.Actor) as ActorComponent | undefined;
  const speakerLanguages = Array.from(
    new Set([
      ...effectiveLanguageIds.map((l) => l.trim().toLowerCase()),
      ...getActorKnownLanguages(state, speakerId),
      ...speakerGrantedLanguages
    ])
  );
  const targetLang =
    effectiveLanguageIds[0]?.trim().toLowerCase() ??
    speakerActor?.primaryLanguage?.trim().toLowerCase() ??
    speakerLanguages[0] ??
    DEFAULT_SHARED_LANGUAGE_ID;

  if (listenerTags.includes(CONSOLE_LANG_TAG.SpeakAll)) {
    return {
      understood: true,
      canSpeakBack: true,
      activeLanguageId: targetLang,
      comprehendedViaMagic: true,
      comprehensionReason: 'Tongues'
    };
  }

  if (listenerTags.includes(CONSOLE_TRAIT_TAG.Telepathy)) {
    return {
      understood: true,
      canSpeakBack: true,
      activeLanguageId: targetLang,
      comprehendedViaMagic: true,
      comprehensionReason: 'Telepathy'
    };
  }

  const speakerSuppressed = speakerDnd.suppressedBundleIds ?? [];
  const speakerHasUniversalSpeech =
    speakerTags.includes(CONSOLE_LANG_TAG.SpeakAll) ||
    (speakerDnd.appliedTemplateIds ?? []).some(
      (tplId) => !speakerSuppressed.includes(tplId) && sysContent?.templates?.[tplId]?.grantsAllLanguages === true
    );
  if (speakerHasUniversalSpeech) {
    return {
      understood: true,
      canSpeakBack: true,
      activeLanguageId: targetLang,
      comprehendedViaMagic: true,
      comprehensionReason: 'Universal Speech'
    };
  }

  const rawListenerLangs = Array.from(
    new Set([...getActorKnownLanguages(state, listenerId), ...listenerGrantedLanguages])
  );
  const listenerLangs = rawListenerLangs.length > 0 ? rawListenerLangs : [DEFAULT_SHARED_LANGUAGE_ID];

  const hasDirectMatch =
    effectiveLanguageIds.length > 0
      ? effectiveLanguageIds.some((l) => listenerLangs.includes(l.trim().toLowerCase()))
      : listenerLangs.includes(targetLang) ||
        (speakerLanguages.length > 0 && speakerLanguages.some((l) => listenerLangs.includes(l)));

  if (hasDirectMatch) {
    return {
      understood: true,
      canSpeakBack: true,
      activeLanguageId: targetLang
    };
  }

  if (listenerTags.includes(CONSOLE_LANG_TAG.ComprehendAll)) {
    return {
      understood: true,
      canSpeakBack: false,
      activeLanguageId: targetLang,
      comprehendedViaMagic: true,
      comprehensionReason: 'Comprehend Languages'
    };
  }

  return {
    understood: false,
    canSpeakBack: false,
    activeLanguageId: targetLang,
    comprehensionReason: `You do not speak ${getLanguageDisplayName(targetLang, state.campaign)}.`
  };
}
