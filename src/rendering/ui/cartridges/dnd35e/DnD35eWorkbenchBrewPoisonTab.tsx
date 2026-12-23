/**
 * @file D&D 3.5e Workbench `Magic Poison (Brew Potion)` Tab (`M233.2`).
 * Projects owned poison vials, actual spellcasting Caster Level selection, and non-compounding
 * Dragon #322 `poisonCost × SL × CL` incremental pricing previews.
 */

import type { JSX } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { getComponent } from '../../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../../core/ecs/ecs_display.ts';
import {
  executeDnD35eBrewMagicPoison,
  resolveActorMaxSpellcastingCasterLevel,
  resolvePoisonMarketPriceGp
} from '../../../../rulesets/dnd35e/afflictions/affliction_crafting.ts';
import {
  calculateMagicPoisonBrewPricing,
  DND35E_POISON_QUALITY_SPECS,
  resolveEffectivePoisonQualities
} from '../../../../rulesets/dnd35e/afflictions/affliction_qualities.ts';
import {
  DND35E_POISON_METADATA_KEY,
  DND35E_POISON_QUALITY_VALUES,
  type DnD35PoisonQualityToken
} from '../../../../rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { parseParameterizedFeatId } from '../../../../rulesets/dnd35e/effect_bundle.ts';
import { getDnD35EntityData, getDnD35ItemsRegistry } from '../../../../rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../../rulesets/dnd35e/types/dnd35e_system.types.ts';
import { ComponentType, type InventoryComponent, type ItemComponent } from '../../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../../types/game-state.types.ts';
import { Button } from '../../primitives/Button.tsx';
import { Chip } from '../../primitives/DataDisplay.tsx';
import { SplitPane } from '../../primitives/Panel.tsx';

/** Props for `<DnD35eWorkbenchBrewPoisonTab />`. */
export interface DnD35eWorkbenchBrewPoisonTabProps {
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

/** Live `Brew Potion` magic poison infusion workbench tab. */
export function DnD35eWorkbenchBrewPoisonTab({
  state,
  playerId,
  feedback,
  onClearFeedback,
  onRunMutation
}: DnD35eWorkbenchBrewPoisonTabProps): JSX.Element {
  const sys = getDnD35SystemContent(state.campaign);
  const playerDnd = getDnD35EntityData(state, playerId);
  const inventory = getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent | undefined;
  const mergedItems = useMemo(() => getDnD35ItemsRegistry(state.campaign), [state.campaign]);
  const actorMaxCl = useMemo(() => resolveActorMaxSpellcastingCasterLevel(state, playerId), [playerId, state]);

  const hasBrewPotionFeat = useMemo(() => {
    return (playerDnd.feats ?? []).some((rawFeatId) => {
      const baseId = parseParameterizedFeatId(rawFeatId).baseFeatId;
      const def = sys?.feats?.[rawFeatId] ?? sys?.feats?.[baseId];
      const prof = def?.itemCreationProfile ?? def?.effectBundle?.itemCreationProfile;
      return prof?.kind === 'potion';
    });
  }, [playerDnd.feats, sys?.feats]);

  const poisonVialIds = useMemo(() => {
    return (inventory?.items ?? []).filter((id) => {
      const ic = getComponent(state, id, ComponentType.Item) as ItemComponent | undefined;
      if (!ic) return false;
      const metaPid = ic.customMetadata?.[DND35E_POISON_METADATA_KEY.PoisonId];
      const pid =
        ic.coatingOverride?.poisonId ??
        (typeof metaPid === 'string' ? metaPid : undefined) ??
        mergedItems[ic.itemId]?.coating?.poisonId;
      return pid !== undefined && sys?.poisons?.[pid]?.kind === 'poison';
    });
  }, [inventory, mergedItems, state, sys?.poisons]);

  const [selectedPoisonVialId, setSelectedPoisonVialId] = useState<EntityId | undefined>(poisonVialIds[0]);
  const [selectedQualities, setSelectedQualities] = useState<ReadonlyArray<DnD35PoisonQualityToken>>([]);
  const [chosenCl, setChosenCl] = useState<number>(Math.max(1, actorMaxCl));

  const activePoisonVialId =
    selectedPoisonVialId !== undefined && poisonVialIds.includes(selectedPoisonVialId)
      ? selectedPoisonVialId
      : poisonVialIds[0];

  const toggleQuality = (token: DnD35PoisonQualityToken): void => {
    setSelectedQualities((prev) => (prev.includes(token) ? prev.filter((q) => q !== token) : [...prev, token]));
  };

  return (
    <SplitPane
      leftWidth="34%"
      left={
        <div className="ui-stack-sm">
          {poisonVialIds.length === 0 ? (
            <div className="ui-text-muted">No poison vials in inventory.</div>
          ) : (
            poisonVialIds.map((vid) => (
              <Button
                key={String(vid)}
                size="sm"
                variant={vid === activePoisonVialId ? 'primary' : 'ghost'}
                onClick={() => {
                  setSelectedPoisonVialId(vid);
                  onClearFeedback();
                }}
              >
                {resolveEntityDisplayName(state, vid, 'Poison Vial')}
              </Button>
            ))
          )}
        </div>
      }
      right={
        activePoisonVialId === undefined ? (
          <div>Select a poison vial to infuse via Brew Potion.</div>
        ) : (
          (() => {
            const vComp = getComponent(state, activePoisonVialId, ComponentType.Item) as ItemComponent | undefined;
            const metaPid = vComp?.customMetadata?.[DND35E_POISON_METADATA_KEY.PoisonId];
            const pid =
              vComp?.coatingOverride?.poisonId ??
              (typeof metaPid === 'string' ? metaPid : undefined) ??
              (vComp ? mergedItems[vComp.itemId]?.coating?.poisonId : undefined);
            const pDef = pid ? sys?.poisons?.[pid] : undefined;
            if (!vComp || !pDef) return <div>Selected vial lacks a valid poison definition.</div>;

            const baseCost = resolvePoisonMarketPriceGp(pDef);
            const prevMarketGp =
              vComp.customBaseValue !== undefined && vComp.customBaseValue > 0
                ? Math.floor(vComp.customBaseValue)
                : baseCost;
            const existingQualities = resolveEffectivePoisonQualities(pDef.qualities, vComp.coatingOverride?.qualities);
            const mergedQualities = resolveEffectivePoisonQualities(existingQualities, selectedQualities);
            const minReqCl = calculateMagicPoisonBrewPricing(baseCost, mergedQualities).minCasterLevel;
            const effectiveCl = Math.max(minReqCl, Math.min(Math.max(1, actorMaxCl), chosenCl));
            const preview = calculateMagicPoisonBrewPricing(baseCost, mergedQualities, effectiveCl, prevMarketGp);
            const clInsufficient = actorMaxCl < preview.minCasterLevel;
            const blockedReason = !hasBrewPotionFeat
              ? 'Requires Brew Potion feat.'
              : clInsufficient
                ? `Requires Caster Level ${preview.minCasterLevel} (actor CL ${actorMaxCl}).`
                : undefined;

            return (
              <div className="ui-stack-md">
                <div className="ui-dnd-chip-row">
                  <Chip active>{`Market ${preview.marketPriceGp} gp`}</Chip>
                  <Chip>{`SL ${preview.spellLevel} × CL ${preview.casterLevel}`}</Chip>
                  <Chip>{`Actor CL ${actorMaxCl}`}</Chip>
                  <Chip>{`Craft ${preview.craftGoldCostGp} gp`}</Chip>
                  <Chip>{`${preview.xpCost} XP • ${preview.craftingDays}d`}</Chip>
                </div>
                {actorMaxCl >= preview.minCasterLevel && actorMaxCl > preview.minCasterLevel && (
                  <div className="ui-dnd-chip-row">
                    <Button
                      size="sm"
                      disabled={effectiveCl <= preview.minCasterLevel}
                      onClick={() => setChosenCl(Math.max(preview.minCasterLevel, effectiveCl - 1))}
                    >
                      CL -
                    </Button>
                    <Chip>{`Infusion CL ${effectiveCl}`}</Chip>
                    <Button
                      size="sm"
                      disabled={effectiveCl >= actorMaxCl}
                      onClick={() => setChosenCl(Math.min(actorMaxCl, effectiveCl + 1))}
                    >
                      CL +
                    </Button>
                  </div>
                )}
                {blockedReason && <div className="ui-text-muted">{blockedReason}</div>}
                {feedback && <div className="ui-text-muted">{feedback}</div>}
                <div className="ui-dnd-chip-row">
                  {DND35E_POISON_QUALITY_VALUES.map((token) => {
                    const spec = DND35E_POISON_QUALITY_SPECS[token];
                    const active = selectedQualities.includes(token);
                    return (
                      <Button
                        key={token}
                        size="sm"
                        variant={active ? 'primary' : 'ghost'}
                        title={spec.description}
                        onClick={() => toggleQuality(token)}
                      >
                        {`${spec.label} (SL ${spec.spellLevel})`}
                      </Button>
                    );
                  })}
                </div>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={selectedQualities.length === 0 || blockedReason !== undefined}
                  onClick={() =>
                    onRunMutation((live) => {
                      const res = executeDnD35eBrewMagicPoison(live, playerId, activePoisonVialId, selectedQualities, {
                        casterLevel: effectiveCl
                      });
                      return { state: res.state, success: res.success, reason: res.reason };
                    })
                  }
                >
                  Infuse Magic Poison
                </Button>
              </div>
            );
          })()
        )
      }
    />
  );
}
