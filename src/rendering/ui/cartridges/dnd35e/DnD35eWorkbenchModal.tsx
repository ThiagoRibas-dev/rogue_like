/**
 * @file D&D 3.5e Enchanting, Poisonmaking & Augment Workbench Modal (`M194` / `M233`).
 * Lets players inspect, enhance (+1..+5 and declarative weapon/armor properties), compose MIC Table 6-11
 * common effects, attach/detach Augment Crystals, synthesize poisons via `Craft (poisonmaking)`, and
 * infuse Dragon #322 magic poisons via `Brew Potion`.
 */

import type { JSX } from 'preact';
import { useCallback, useMemo, useState } from 'preact/hooks';
import { getComponent, getPlayerEntityId } from '../../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../../core/ecs/ecs_display.ts';
import { getGameState, setGameState } from '../../../../core/game-loop.ts';
import { markAllDomainsDirty } from '../../../../core/presentation_queue.ts';
import { DND35E_CP_PER_GP } from '../../../../rulesets/dnd35e/currency.ts';
import {
  computeItemConstructionCost,
  executeItemConstruction
} from '../../../../rulesets/dnd35e/equipment/item_construction.ts';
import { parseParameterizedFeatId } from '../../../../rulesets/dnd35e/effect_bundle.ts';
import {
  applyWorkbenchEnchantment,
  attachSocketToItem,
  computeArmorOrWeaponBasePriceGp,
  computeCommonEffectPriceGp,
  computeCraftingCostAndDays,
  detachSocketFromItem,
  resolveCraftingRules,
  resolveHostItemCraftCategory,
  validateEnhancementCompatibility,
  validateSocketAttachment
} from '../../../../rulesets/dnd35e/equipment/item_crafting.ts';
import {
  collectItemEnhancementIds,
  resolveEffectiveItemDefinition,
  resolveEffectiveItemEnhancementBonus
} from '../../../../rulesets/dnd35e/equipment/item_inheritance.ts';
import { getDnD35EntityData, getDnD35ItemsRegistry } from '../../../../rulesets/dnd35e/srd_registry.ts';
import {
  type DnD35ItemEnhancement,
  getDnD35SystemContent
} from '../../../../rulesets/dnd35e/types/dnd35e_system.types.ts';
import { getEntityCurrencyBalance } from '../../../../systems/currency.system.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type FighterComponent,
  type InventoryComponent,
  type ItemComponent
} from '../../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../../types/game-state.types.ts';
import { closeCartridgeModal } from '../../cartridge_ui_registry.ts';
import { Button } from '../../primitives/Button.tsx';
import { Chip } from '../../primitives/DataDisplay.tsx';
import { ModalShell } from '../../primitives/ModalShell.tsx';
import { SplitPane } from '../../primitives/Panel.tsx';
import { DnD35eWorkbenchBrewPoisonTab } from './DnD35eWorkbenchBrewPoisonTab.tsx';
import { DnD35eWorkbenchPoisonTab } from './DnD35eWorkbenchPoisonTab.tsx';

/** Props for `<DnD35eWorkbenchModal />`. */
export interface DnD35eWorkbenchModalProps {
  readonly state: GameState;
}

/** D&D 3.5e Workbench modal hosting Enchant & Socket, Poisonmaking, and Brew Potion tabs. */
export function DnD35eWorkbenchModal({ state }: DnD35eWorkbenchModalProps): JSX.Element {
  const playerId = getPlayerEntityId(state);
  const sys = getDnD35SystemContent(state.campaign);
  const craftingRules = resolveCraftingRules(sys);

  const handleClose = useCallback((): void => {
    const live = getGameState() ?? state;
    setGameState(closeCartridgeModal(live));
    markAllDomainsDirty();
  }, [state]);

  if (playerId === undefined) {
    return (
      <ModalShell title="Enchanting & Augment Workbench" size="lg" onClose={handleClose}>
        <div className="ui-dnd-card__sub">No player entity found.</div>
      </ModalShell>
    );
  }

  const inventory = getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent | undefined;
  const equipment = getComponent(state, playerId, ComponentType.Equipment) as EquipmentComponent | undefined;
  const fighter = getComponent(state, playerId, ComponentType.Fighter) as FighterComponent | undefined;
  const playerDnd = getDnD35EntityData(state, playerId);
  const itemCreationFeats = (playerDnd.feats ?? [])
    .map((fid) => {
      const baseId = parseParameterizedFeatId(fid).baseFeatId;
      return sys?.feats?.[fid] ?? sys?.feats?.[baseId];
    })
    .filter((f): f is NonNullable<typeof f> => {
      const prof = f?.itemCreationProfile ?? f?.effectBundle?.itemCreationProfile;
      return Boolean(prof && prof.kind !== 'potion');
    });
  const playerGoldGp = Math.floor(getEntityCurrencyBalance(state, playerId) / DND35E_CP_PER_GP);

  const candidateItemIds = useMemo(() => {
    const seen = new Set<EntityId>();
    const list: EntityId[] = [];
    for (const s of equipment?.slots ?? []) {
      if (s.equippedItem !== null && !seen.has(s.equippedItem)) {
        seen.add(s.equippedItem);
        list.push(s.equippedItem);
      }
    }
    for (const id of inventory?.items ?? []) {
      if (!seen.has(id)) {
        seen.add(id);
        list.push(id);
      }
    }
    return list;
  }, [equipment, inventory]);

  const [activeTab, setActiveTab] = useState<'enchant' | 'poison' | 'brew_poison'>('enchant');
  const [selectedItemId, setSelectedItemId] = useState<EntityId | undefined>(candidateItemIds[0]);
  const [feedback, setFeedback] = useState<string>('');
  const mergedItems = useMemo(() => getDnD35ItemsRegistry(state.campaign), [state.campaign]);

  const activeItemId =
    selectedItemId !== undefined && candidateItemIds.includes(selectedItemId) ? selectedItemId : candidateItemIds[0];
  const activeComp =
    activeItemId !== undefined
      ? (getComponent(state, activeItemId, ComponentType.Item) as ItemComponent | undefined)
      : undefined;
  const rawDef = activeComp ? mergedItems[activeComp.itemId] : undefined;
  const effDef = rawDef ? resolveEffectiveItemDefinition(rawDef, mergedItems, activeComp) : undefined;

  const socketCrystalsInInv = useMemo(() => {
    return (inventory?.items ?? []).filter((id) => {
      const ic = getComponent(state, id, ComponentType.Item) as ItemComponent | undefined;
      return ic !== undefined && mergedItems[ic.itemId]?.socketDescriptor !== undefined;
    });
  }, [inventory, mergedItems, state]);

  const runMutation = (
    fn: (liveState: GameState) => {
      readonly state: GameState;
      readonly success: boolean;
      readonly reason?: string | undefined;
    }
  ): void => {
    const live = getGameState() ?? state;
    const res = fn(live);
    if (res.success) {
      setGameState(res.state);
      markAllDomainsDirty();
      setFeedback('Applied cleanly.');
    } else {
      setFeedback(res.reason ?? 'Cannot apply.');
    }
  };

  const enhResolved = effDef ? resolveEffectiveItemEnhancementBonus(effDef, activeComp) : undefined;
  const enhReg = sys?.itemEnhancements ?? {};
  const existingEnhIds = effDef ? collectItemEnhancementIds(effDef, activeComp) : [];
  const existingEnhs = existingEnhIds.map((id) => enhReg[id]).filter((e): e is DnD35ItemEnhancement => e !== undefined);
  const hostCraftCat = effDef ? resolveHostItemCraftCategory(effDef) : undefined;

  return (
    <ModalShell
      title="Enchanting & Augment Workbench"
      subtitle={`Gold: ${playerGoldGp} gp | XP: ${fighter?.xp ?? 0} | Shift+W`}
      size="lg"
      scrollMode="panes"
      onClose={handleClose}
    >
      <div className="ui-dnd-chip-row">
        <Button
          size="sm"
          variant={activeTab === 'enchant' ? 'primary' : 'ghost'}
          onClick={() => setActiveTab('enchant')}
        >
          Enchant &amp; Socket
        </Button>
        <Button size="sm" variant={activeTab === 'poison' ? 'primary' : 'ghost'} onClick={() => setActiveTab('poison')}>
          Poisonmaking
        </Button>
        <Button
          size="sm"
          variant={activeTab === 'brew_poison' ? 'primary' : 'ghost'}
          onClick={() => setActiveTab('brew_poison')}
        >
          Magic Poison (Brew Potion)
        </Button>
      </div>
      {activeTab === 'poison' ? (
        <DnD35eWorkbenchPoisonTab
          state={state}
          playerId={playerId}
          feedback={feedback}
          onClearFeedback={() => setFeedback('')}
          onRunMutation={runMutation}
        />
      ) : activeTab === 'brew_poison' ? (
        <DnD35eWorkbenchBrewPoisonTab
          state={state}
          playerId={playerId}
          feedback={feedback}
          onClearFeedback={() => setFeedback('')}
          onRunMutation={runMutation}
        />
      ) : (
        <SplitPane
          leftWidth="34%"
          left={
            <div className="ui-stack-sm">
              {candidateItemIds.map((id) => (
                <Button
                  key={String(id)}
                  size="sm"
                  variant={id === activeItemId ? 'primary' : 'ghost'}
                  onClick={() => {
                    setSelectedItemId(id);
                    setFeedback('');
                  }}
                >
                  {resolveEntityDisplayName(state, id, 'Item')}
                </Button>
              ))}
              {itemCreationFeats.length > 0 && (
                <div className="ui-stack-sm">
                  <strong>Item Construction</strong>
                  {itemCreationFeats.map((featDef) => {
                    const prof = featDef.itemCreationProfile ?? featDef.effectBundle?.itemCreationProfile;
                    if (!prof) return null;
                    const sampleCost = computeItemConstructionCost(prof, 1, Math.max(1, fighter?.level ?? 1));
                    return (
                      <Button
                        key={featDef.id}
                        size="sm"
                        disabled={prof.requiresDeityLink === true && !playerDnd.deityId}
                        onClick={() =>
                          runMutation((live) =>
                            executeItemConstruction(live, playerId, {
                              featId: featDef.id,
                              itemKind: prof.kind,
                              customName: `${featDef.name} Item`,
                              spellOrPowerLevel: 1,
                              casterLevel: Math.max(1, fighter?.level ?? 1),
                              ...(playerDnd.deityId ? { deityId: playerDnd.deityId } : {})
                            })
                          )
                        }
                      >
                        Craft ({sampleCost.goldCostGp} gp / {sampleCost.xpCost} xp)
                      </Button>
                    );
                  })}
                </div>
              )}
            </div>
          }
          right={
            !activeItemId || !activeComp || !effDef || !enhResolved ? (
              <div>Select an item in inventory or equipped gear.</div>
            ) : (
              <div className="ui-stack-md">
                <div className="ui-dnd-chip-row">
                  <Chip active>{`Perm +${enhResolved.permanentBonus}`}</Chip>
                  {enhResolved.overlayTempBonus > 0 && <Chip active>{`Overlay +${enhResolved.overlayTempBonus}`}</Chip>}
                  <Chip>{`Effective +${enhResolved.effectiveBonus}`}</Chip>
                </div>
                {feedback && <div className="ui-text-muted">{feedback}</div>}
                {hostCraftCat !== undefined && (
                  <div className="ui-stack-sm">
                    <strong>Permanent Enhancement (+1 to +5)</strong>
                    <div className="ui-dnd-chip-row">
                      {[1, 2, 3, 4, 5].map((bonus) => {
                        const nextPriced = computeArmorOrWeaponBasePriceGp({
                          kind: hostCraftCat,
                          actualEnhancement: bonus,
                          enhancements: existingEnhs,
                          isDoubleWeapon: effDef.weaponStats?.isDoubleWeapon,
                          includeMasterworkCost: false,
                          rules: craftingRules
                        });
                        const curPriced = computeArmorOrWeaponBasePriceGp({
                          kind: hostCraftCat,
                          actualEnhancement: enhResolved.permanentBonus,
                          enhancements: existingEnhs,
                          isDoubleWeapon: effDef.weaponStats?.isDoubleWeapon,
                          includeMasterworkCost: false,
                          rules: craftingRules
                        });
                        const delta = computeCraftingCostAndDays({
                          targetBasePriceGp: nextPriced.basePriceGp,
                          previousBasePriceGp: curPriced.basePriceGp,
                          rules: craftingRules
                        });
                        return (
                          <Button
                            key={bonus}
                            size="sm"
                            disabled={bonus <= enhResolved.permanentBonus || !nextPriced.valid}
                            title={
                              nextPriced.reason ??
                              `Upgrade to +${bonus}: ${delta.goldCostGp} gp, ${delta.xpCost} XP, ${delta.craftingDays} day(s)`
                            }
                            onClick={() =>
                              runMutation((live) =>
                                applyWorkbenchEnchantment(live, playerId, activeItemId, {
                                  kind: 'set_enhancement',
                                  bonus
                                })
                              )
                            }
                          >
                            +{bonus} ({delta.goldCostGp} gp / {delta.xpCost} xp / {delta.craftingDays}d)
                          </Button>
                        );
                      })}
                      <Button
                        size="sm"
                        title="Imbue this item with a permanent magical glow (20 ft bright / 40 ft shadowy illumination)."
                        onClick={() =>
                          runMutation((live) =>
                            applyWorkbenchEnchantment(live, playerId, activeItemId, { kind: 'grant_glow' })
                          )
                        }
                      >
                        Grant Magic Glow (20/40 ft)
                      </Button>
                    </div>
                    <strong>Special Properties</strong>
                    <div className="ui-dnd-chip-row">
                      {Object.values(enhReg).map((enh) => {
                        const compat = validateEnhancementCompatibility(
                          effDef,
                          activeComp,
                          enh,
                          existingEnhs,
                          craftingRules,
                          state
                        );
                        const alreadyHas = existingEnhIds.includes(enh.id);
                        if (!compat.valid && !alreadyHas) return null;
                        return (
                          <Button
                            key={enh.id}
                            size="sm"
                            disabled={alreadyHas}
                            title={alreadyHas ? 'Already applied.' : (enh.description ?? enh.name)}
                            onClick={() =>
                              runMutation((live) =>
                                applyWorkbenchEnchantment(live, playerId, activeItemId, {
                                  kind: 'add_enhancement',
                                  enhancementId: enh.id
                                })
                              )
                            }
                          >
                            {enh.name}
                          </Button>
                        );
                      })}
                    </div>
                  </div>
                )}
                {effDef.equippable && (
                  <div className="ui-stack-sm">
                    <strong>MIC Table 6-11 Slot-Combined Common Effects</strong>
                    <div className="ui-dnd-chip-row">
                      {Object.values(craftingRules.commonEffects).flatMap((ce) =>
                        ce.allowedTiers.map((tier) => {
                          const priced = computeCommonEffectPriceGp(ce, tier, effDef.equippable?.slot, craftingRules);
                          if (!priced.valid || !priced.isAffinitySlot) return null;
                          const existingTier = activeComp.combinedEffects?.find((e) => e.effectId === ce.id)?.tier ?? 0;
                          return (
                            <Button
                              key={`${ce.id}:${tier}`}
                              size="sm"
                              disabled={tier <= existingTier}
                              onClick={() =>
                                runMutation((live) =>
                                  applyWorkbenchEnchantment(live, playerId, activeItemId, {
                                    kind: 'attach_mic_effect',
                                    effectId: ce.id,
                                    tier
                                  })
                                )
                              }
                            >
                              +{tier} {ce.name} ({priced.marketPriceGp} gp)
                            </Button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
                <div className="ui-stack-sm">
                  <strong>Augment Crystal Sockets</strong>
                  {(activeComp.attachedSockets ?? []).map((sId) => (
                    <div key={String(sId)} className="ui-dnd-chip-row">
                      <Chip>{resolveEntityDisplayName(state, sId, 'Crystal')}</Chip>
                      <Button
                        size="sm"
                        onClick={() => runMutation((live) => detachSocketFromItem(live, playerId, activeItemId, sId))}
                      >
                        Detach
                      </Button>
                    </div>
                  ))}
                  <div className="ui-dnd-chip-row">
                    {socketCrystalsInInv.map((sId) => {
                      const sComp = getComponent(state, sId, ComponentType.Item) as ItemComponent | undefined;
                      const sDef = sComp ? mergedItems[sComp.itemId] : undefined;
                      if (!sDef) return null;
                      const v = validateSocketAttachment(effDef, activeComp, sDef);
                      return (
                        <Button
                          key={String(sId)}
                          size="sm"
                          disabled={!v.valid}
                          title={v.reason ?? sDef.description}
                          onClick={() => runMutation((live) => attachSocketToItem(live, playerId, activeItemId, sId))}
                        >
                          Socket {sDef.name}
                        </Button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )
          }
        />
      )}
    </ModalShell>
  );
}
