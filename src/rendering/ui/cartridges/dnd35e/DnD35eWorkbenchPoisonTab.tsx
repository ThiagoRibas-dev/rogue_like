/**
 * @file D&D 3.5e Workbench `Craft (poisonmaking)` Tab (`M233.1`).
 * Projects owned raw venom glands, weekly `check × DC` gp progress, `Craft (alchemy) -4` fallback,
 * and matching alchemy/poisonmaking workshop bill enqueueing from live ECS state.
 */

import type { JSX } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import {
  executeDnD35eCraftPoisonmakingWeek,
  findMatchingRawVenomGland,
  REFINE_POISON_RECIPE_ID,
  resolvePoisonCraftDc,
  resolvePoisonMarketPriceGp
} from '../../../../rulesets/dnd35e/afflictions/affliction_crafting.ts';
import { getDnD35EntityData } from '../../../../rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../../rulesets/dnd35e/types/dnd35e_system.types.ts';
import { enqueueCraftingBill } from '../../../../systems/labor/workshop.system.ts';
import type { EntityId, GameState } from '../../../../types/game-state.types.ts';
import { Button } from '../../primitives/Button.tsx';
import { Chip } from '../../primitives/DataDisplay.tsx';
import { SplitPane } from '../../primitives/Panel.tsx';

/** Props for `<DnD35eWorkbenchPoisonTab />`. */
export interface DnD35eWorkbenchPoisonTabProps {
  readonly state: GameState;
  readonly playerId: EntityId;
  readonly feedback: string;
  readonly onClearFeedback: () => void;
  readonly onRunMutation: (
    fn: (liveState: GameState) => {
      readonly state: GameState;
      readonly success: boolean;
      readonly reason?: string | undefined;
    }
  ) => void;
}

const RAW_GLAND_COST_DIVISOR = 6;
const STANDARD_RAW_COST_DIVISOR = 3;

/** Live `Craft (poisonmaking)` workbench tab for weekly synthesis and matching workshop bills. */
export function DnD35eWorkbenchPoisonTab({
  state,
  playerId,
  feedback,
  onClearFeedback,
  onRunMutation
}: DnD35eWorkbenchPoisonTabProps): JSX.Element {
  const sys = getDnD35SystemContent(state.campaign);
  const playerDnd = getDnD35EntityData(state, playerId);
  const [selectedPoisonId, setSelectedPoisonId] = useState<string>('');

  const poisonEntries = useMemo(() => {
    return Object.values(sys?.poisons ?? {})
      .filter((p) => p.kind === 'poison')
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [sys?.poisons]);

  const effectivePoisonId =
    selectedPoisonId && sys?.poisons?.[selectedPoisonId] ? selectedPoisonId : (poisonEntries[0]?.id ?? '');

  const refineRecipe = state.campaign.rules.craftingRecipes?.[REFINE_POISON_RECIPE_ID];
  const matchingWorkshops = useMemo(() => {
    if (!refineRecipe) return [];
    return Object.values(state.colonyState?.workshops ?? {}).filter(
      (ws) => ws.workshopTag === refineRecipe.workshopTag
    );
  }, [refineRecipe, state.colonyState?.workshops]);

  const pDef = sys?.poisons?.[effectivePoisonId];
  const poisonRanks = playerDnd.skillRanks['craft_poisonmaking'] ?? 0;
  const alchemyRanks = playerDnd.skillRanks['craft_alchemy'] ?? 0;
  const usesAlchemyFallback = poisonRanks <= 0 && alchemyRanks > 0;

  return (
    <SplitPane
      leftWidth="34%"
      left={
        <div className="ui-stack-sm">
          {poisonEntries.map((entry) => {
            const hasGland = findMatchingRawVenomGland(state, playerId, entry.id) !== undefined;
            return (
              <Button
                key={entry.id}
                size="sm"
                variant={entry.id === effectivePoisonId ? 'primary' : 'ghost'}
                onClick={() => {
                  setSelectedPoisonId(entry.id);
                  onClearFeedback();
                }}
              >
                {entry.name}
                {hasGland ? ' [Gland]' : ''}
              </Button>
            );
          })}
        </div>
      }
      right={
        !pDef ? (
          <div>No poisons registered.</div>
        ) : (
          (() => {
            const marketGp = resolvePoisonMarketPriceGp(pDef);
            const craftDc = resolvePoisonCraftDc(pDef);
            const hasGland = findMatchingRawVenomGland(state, playerId, pDef.id) !== undefined;
            const rawCostGp = Math.max(
              1,
              Math.floor(marketGp / (hasGland ? RAW_GLAND_COST_DIVISOR : STANDARD_RAW_COST_DIVISOR))
            );
            const project = playerDnd.poisonmakingProjects?.[pDef.id];
            return (
              <div className="ui-stack-md">
                <div className="ui-dnd-chip-row">
                  <Chip active>{`Market ${marketGp} gp`}</Chip>
                  <Chip>{`DC ${craftDc}`}</Chip>
                  <Chip>{hasGland ? `Gland + ${rawCostGp} gp (1/6)` : `Raw ${rawCostGp} gp (1/3)`}</Chip>
                  <Chip>{usesAlchemyFallback ? 'Craft (alchemy) -4' : 'Craft (poisonmaking)'}</Chip>
                </div>
                {project && (
                  <div className="ui-text-muted">
                    {`Progress: ${project.progressGp}/${project.targetMarketPriceGp} gp • Weeks: ${project.weeksSpent}${
                      project.pendingReplacementGoldGp > 0
                        ? ` • Ruined replacement: ${project.pendingReplacementGoldGp} gp`
                        : ''
                    }`}
                  </div>
                )}
                {feedback && <div className="ui-text-muted">{feedback}</div>}
                <div className="ui-dnd-chip-row">
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() =>
                      onRunMutation((live) => {
                        const res = executeDnD35eCraftPoisonmakingWeek(live, playerId, pDef.id);
                        return { state: res.state, success: res.success, reason: res.reason };
                      })
                    }
                  >
                    Work 1 Week (check × DC gp)
                  </Button>
                  {matchingWorkshops.length > 0 && (
                    <Button
                      size="sm"
                      onClick={() =>
                        onRunMutation((live) => {
                          const ws = matchingWorkshops[0]!;
                          const nextState = enqueueCraftingBill(live, ws.workshopEntityId, {
                            billId: `poison_bill_${live.globalTurn}_${ws.bills.length + 1}_${pDef.id}`,
                            recipeId: REFINE_POISON_RECIPE_ID,
                            targetCount: 1,
                            recipeContext: { poisonId: pDef.id }
                          });
                          return { state: nextState, success: true };
                        })
                      }
                    >
                      Queue Workshop Bill
                    </Button>
                  )}
                </div>
              </div>
            );
          })()
        )
      }
    />
  );
}
