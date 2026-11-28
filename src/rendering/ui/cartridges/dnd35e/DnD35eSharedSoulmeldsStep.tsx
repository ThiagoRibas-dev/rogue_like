/**
 * @file Shared 2-Pane Preact Soulmeld Selection Step (`DnD35eSharedSoulmeldsStep.tsx`, Milestone 197.2).
 * Used in both Character Creation (`CharBuilderSoulmeldsStep`) and Level-Up modals for meldshaping classes.
 */

import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import type { CharacterCreationDraft } from '../../../../rulesets/dnd35e/character_builder.ts';
import { CHAKRA_SLOT_DEFINITIONS } from '../../../../rulesets/dnd35e/magic/incarnum.ts';
import type {
  DnD35ClassDefinition,
  DnD35SystemContent
} from '../../../../rulesets/dnd35e/types/dnd35e_system.types.ts';
import { getDnD35SystemContent } from '../../../../rulesets/dnd35e/types/dnd35e_system.types.ts';
import type { GameState } from '../../../../types/game-state.types.ts';
import { Button } from '../../primitives/Button.tsx';
import { Badge } from '../../primitives/DataDisplay.tsx';

const MIN_MELDSHAPING_CON_OFFSET = 10;

/** Props for `<DnD35eSharedSoulmeldsStep />`. */
export interface DnD35eSharedSoulmeldsStepProps {
  readonly sys: DnD35SystemContent;
  readonly classDef: DnD35ClassDefinition;
  readonly maxShapedLimit: number;
  readonly priorShapedSoulmelds: ReadonlyArray<string>;
  readonly selectedSoulmelds: ReadonlyArray<string>;
  readonly onUpdateSelectedSoulmelds: (nextSoulmelds: string[]) => void;
}

/**
 * Shared 2-pane Soulmeld shaping picker displaying eligible class-list soulmelds and Chakra Bind details.
 */
export function DnD35eSharedSoulmeldsStep({
  sys,
  classDef,
  maxShapedLimit,
  priorShapedSoulmelds,
  selectedSoulmelds,
  onUpdateSelectedSoulmelds
}: DnD35eSharedSoulmeldsStepProps): JSX.Element {
  const listId = classDef.meldshaperProfile?.meldshaperListId ?? '';
  const eligibleSoulmelds = Object.values(sys.soulmelds ?? {})
    .filter((m) => m.classLists.includes(listId))
    .sort((a, b) => a.name.localeCompare(b.name));

  const [inspectedId, setInspectedId] = useState<string>(eligibleSoulmelds[0]?.id ?? '');
  const activeMeld = sys.soulmelds?.[inspectedId] ?? eligibleSoulmelds[0];
  const combinedShaped = Array.from(new Set([...priorShapedSoulmelds, ...selectedSoulmelds]));

  const handleToggle = (meldId: string): void => {
    if (priorShapedSoulmelds.includes(meldId)) return;
    if (selectedSoulmelds.includes(meldId)) {
      onUpdateSelectedSoulmelds(selectedSoulmelds.filter((id) => id !== meldId));
      return;
    }
    if (combinedShaped.length >= maxShapedLimit) return;
    onUpdateSelectedSoulmelds([...selectedSoulmelds, meldId]);
  };

  return (
    <div className="ui-dnd-builder-2pane">
      <div className="ui-dnd-col">
        <div className="ui-dnd-subbanner">
          {`${classDef.name} Soulmelds (${combinedShaped.length} / ${maxShapedLimit} Shaped)`}
        </div>
        <div className="ui-dnd-card-list">
          {eligibleSoulmelds.map((meld) => {
            const isPrior = priorShapedSoulmelds.includes(meld.id);
            const isSelected = isPrior || selectedSoulmelds.includes(meld.id);
            const canAdd = !isSelected && combinedShaped.length < maxShapedLimit;
            return (
              <div
                key={meld.id}
                className={`ui-dnd-card${activeMeld?.id === meld.id ? ' ui-dnd-card--selected' : ''}`}
                onClick={() => setInspectedId(meld.id)}
              >
                <div className="ui-dnd-card__row">
                  <span className="ui-dnd-card__title">{meld.name}</span>
                  <div className="ui-dnd-list-row__actions">
                    <Badge tone="neutral">{meld.chakras.join(' / ')}</Badge>
                    <Button
                      variant={isSelected ? 'primary' : 'secondary'}
                      size="sm"
                      disabled={isPrior || (!isSelected && !canAdd)}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleToggle(meld.id);
                      }}
                    >
                      {isPrior ? 'Shaped' : isSelected ? '✓ Selected' : '+ Shape'}
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="ui-dnd-col">
        <div className="ui-dnd-subbanner">Soulmeld Inspector</div>
        {activeMeld ? (
          <div className="ui-dnd-card-list">
            <div className="ui-dnd-card">
              <div className="ui-dnd-card__title">{activeMeld.name}</div>
              <div className="ui-dnd-card__sub">{activeMeld.description}</div>
              <div className="ui-dnd-card__sub">
                {`Chakras: ${activeMeld.chakras
                  .map((c) => {
                    const def = CHAKRA_SLOT_DEFINITIONS[c];
                    return def.locksEquipmentSlot
                      ? `${def.label} (locks ${def.equipmentSlotType})`
                      : `${def.label} (virtual)`;
                  })
                  .join(', ')}`}
              </div>
              {Object.entries(activeMeld.boundEffectsByChakra ?? {}).map(([chId, eff]) => (
                <div key={chId} className="ui-dnd-card__sub">
                  <strong>{`${chId.toUpperCase()} Bind: `}</strong>
                  {eff.description}
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="ui-dnd-card__sub">No eligible soulmelds found for this class.</div>
        )}
      </div>
    </div>
  );
}

/** Props for `<CharBuilderSoulmeldsStep />`. */
export interface CharBuilderSoulmeldsStepProps {
  readonly state: GameState;
  readonly draft: CharacterCreationDraft;
  readonly onUpdateDraft: (next: CharacterCreationDraft) => void;
}

/** Character Creation wrapper for `<DnD35eSharedSoulmeldsStep />`. */
export function CharBuilderSoulmeldsStep({
  state,
  draft,
  onUpdateDraft
}: CharBuilderSoulmeldsStepProps): JSX.Element | null {
  const sys = getDnD35SystemContent(state.campaign);
  const cls = sys?.classes[draft.classId];
  const race = sys?.races[draft.raceId];
  if (!sys || !cls?.meldshaperProfile) return null;

  const conScore = (draft.baseAbilityScores.con ?? 10) + (race?.abilityAdjustments.con ?? 0);
  const conCap = Math.max(0, conScore - MIN_MELDSHAPING_CON_OFFSET);
  const matrixCap = cls.meldshaperProfile.soulmeldsByClassLevel['1'] ?? 0;
  const maxShapedLimit = Math.min(matrixCap, conCap);

  return (
    <DnD35eSharedSoulmeldsStep
      sys={sys}
      classDef={cls}
      maxShapedLimit={maxShapedLimit}
      priorShapedSoulmelds={[]}
      selectedSoulmelds={draft.selectedSoulmelds ?? []}
      onUpdateSelectedSoulmelds={(next) => onUpdateDraft({ ...draft, selectedSoulmelds: next })}
    />
  );
}
