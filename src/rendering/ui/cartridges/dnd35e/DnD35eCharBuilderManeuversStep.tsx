/**
 * @file Character Creation Maneuvers & Stances step wrapper delegating to `<DnD35eSharedManeuversStep />`.
 */

import type { JSX } from 'preact';
import { getPlayerEntityId } from '../../../../core/ecs/ecs_core.ts';
import {
  buildCreationDraftPrerequisiteContext,
  type CharacterCreationDraft
} from '../../../../rulesets/dnd35e/character_builder.ts';
import { lookupInitiatorMatrixCount } from '../../../../rulesets/dnd35e/combat/initiator.ts';
import { parseParameterizedFeatId } from '../../../../rulesets/dnd35e/effect_bundle.ts';
import { getDnD35SystemContent } from '../../../../rulesets/dnd35e/types/dnd35e_system.types.ts';
import type { GameState } from '../../../../types/game-state.types.ts';
import { DnD35eSharedManeuversStep } from './DnD35eSharedManeuversStep.tsx';

/** Props for `<CharBuilderManeuversStep />`. */
export interface CharBuilderManeuversStepProps {
  readonly state: GameState;
  readonly draft: CharacterCreationDraft;
  readonly onUpdateDraft: (next: CharacterCreationDraft) => void;
}

/**
 * Character Creation Maneuvers & Stances step wrapper delegating to `<DnD35eSharedManeuversStep />`.
 */
export function CharBuilderManeuversStep({
  state,
  draft,
  onUpdateDraft
}: CharBuilderManeuversStepProps): JSX.Element | null {
  const sys = getDnD35SystemContent(state.campaign);
  const playerId = getPlayerEntityId(state);
  if (!sys || playerId === undefined) return null;

  const cls = sys.classes[draft.classId];
  const initProf = cls?.initiatorProfile;
  const hasManeuverFeat = draft.selectedFeats.some((raw) => {
    const { baseFeatId } = parseParameterizedFeatId(raw);
    return sys.feats[baseFeatId]?.grantsManeuverSelection !== undefined;
  });
  if (!cls || (!initProf && !hasManeuverFeat)) return null;

  const maneuverSlots = initProf ? lookupInitiatorMatrixCount(initProf.maneuversKnownByLevel, 1) : 0;
  const stanceSlots = initProf ? lookupInitiatorMatrixCount(initProf.stancesKnownByLevel, 1) : 0;
  const baseCtx = buildCreationDraftPrerequisiteContext(draft, sys, draft.selectedFeats, [], []);

  return (
    <DnD35eSharedManeuversStep
      sys={sys}
      classDef={cls}
      initiatorLevel={baseCtx.initiatorLevel ?? 1}
      maneuverSlots={maneuverSlots}
      stanceSlots={stanceSlots}
      canSwapManeuver={false}
      priorKnownManeuvers={[]}
      priorKnownStances={[]}
      selectedManeuvers={draft.selectedManeuvers ?? []}
      selectedStances={draft.selectedStances ?? []}
      selectedFeats={draft.selectedFeats}
      onUpdateSelectedFeats={(nextFeats) => onUpdateDraft({ ...draft, selectedFeats: nextFeats })}
      buildPrereqContext={(accM, accS) =>
        buildCreationDraftPrerequisiteContext(draft, sys, draft.selectedFeats, accM, accS)
      }
      onUpdateSelections={({ selectedManeuvers, selectedStances }) =>
        onUpdateDraft({
          ...draft,
          selectedManeuvers,
          selectedStances
        })
      }
    />
  );
}
