/**
 * @file NWN2-Style Preact Quickcast Overlay (`DnD35eQuickcastOverlay.tsx`, Milestone 163).
 * Renders metamagic & spontaneous conversion toggle chips, collapsible class accordions,
 * 0–9 level spine rows, and school-tinted keyboard-focusable spell tiles.
 */

import type { JSX } from 'preact';
import { useCallback, useState } from 'preact/hooks';
import { buildPoolEffectId, CONSOLE_EFFECT_ID_PREFIX } from '../../../../constants/protocol_keys.constants.ts';
import { getPlayerEntityId } from '../../../../core/ecs/ecs_core.ts';
import { getGameState, queuePlayerIntent, setGameState } from '../../../../core/game-loop.ts';
import { markAllDomainsDirty } from '../../../../core/presentation_queue.ts';
import { DND35E_INCARNUM_KEY } from '../../../../rulesets/dnd35e/constants/protocol_keys.constants.ts';
import {
  buildDnD35eQuickcastModel,
  type QuickcastBreathModeTile,
  type QuickcastMetaBreathToggle,
  type QuickcastMetaSlaToggle,
  type QuickcastModifierToggle,
  type QuickcastPsionicTile,
  type QuickcastSlaTile,
  type QuickcastSpellTile
} from '../../../../rulesets/dnd35e/ui/dnd35e_quickcast_model.ts';
import type { EntityId, GameState } from '../../../../types/game-state.types.ts';
import { IntentType } from '../../../../types/intents/intent.enum.ts';
import { closeCartridgeModal } from '../../cartridge_ui_registry.ts';
import {
  initiatePoolAbilityFromUI,
  initiatePsionicAbilityFromUI,
  initiateSpellCastFromUI
} from '../../dnd35e_spell_cast_ui.ts';
import { Accordion } from '../../primitives/Accordion.tsx';
import { Button } from '../../primitives/Button.tsx';
import { Badge, Chip } from '../../primitives/DataDisplay.tsx';
import { ModalShell } from '../../primitives/ModalShell.tsx';

const SCHOOL_GLYPHS: Readonly<Record<string, string>> = {
  abjuration: '🛡',
  conjuration: '🌀',
  divination: '👁',
  enchantment: '💫',
  evocation: '🔥',
  illusion: '🎭',
  necromancy: '💀',
  transmutation: '⚗',
  universal: '✦'
};

const DISCIPLINE_GLYPHS: Readonly<Record<string, string>> = {
  clairsentience: '👁',
  metacreativity: '💎',
  psychokinesis: '⚡',
  psychometabolism: '🧬',
  psychoportation: '🌀',
  telepathy: '🧠'
};

function isSpontaneousModifierKind(kind: QuickcastModifierToggle['kind']): boolean {
  return (
    kind === 'spontaneous_cure' ||
    kind === 'spontaneous_inflict' ||
    kind === 'spontaneous_sna' ||
    kind === 'spontaneous_domain'
  );
}

/** Props for `<DnD35eQuickcastOverlay />`. */
export interface DnD35eQuickcastOverlayProps {
  readonly state: GameState;
}

/**
 * Accessible Preact Quickcast modal overlay with metamagic toggles, class accordions, and spell tiles.
 */
export function DnD35eQuickcastOverlay({ state }: DnD35eQuickcastOverlayProps): JSX.Element {
  const [activeModifierIds, setActiveModifierIds] = useState<ReadonlyArray<string>>([]);
  const [activeMetaSlaFeatIds, setActiveMetaSlaFeatIds] = useState<ReadonlyArray<string>>([]);
  const [collapsedClassIds, setCollapsedClassIds] = useState<ReadonlyArray<string>>([]);
  const [draftEssentia, setDraftEssentia] = useState<Readonly<Record<string, number>> | null>(null);
  const [augmentPpByPowerId, setAugmentPpByPowerId] = useState<Readonly<Record<string, number>>>({});

  const handleClose = useCallback((): void => {
    const live = getGameState() ?? state;
    setGameState(closeCartridgeModal(live));
    markAllDomainsDirty();
  }, [state]);

  const playerId = getPlayerEntityId(state);
  if (playerId === undefined) {
    return (
      <ModalShell title="Quickcast Spells" size="lg" showHelpHint onClose={handleClose}>
        <div className="ui-dnd-card__sub">No player entity found.</div>
      </ModalShell>
    );
  }

  const model = buildDnD35eQuickcastModel(state, playerId, {
    activeModifierIds,
    collapsedClassIds,
    augmentPpByPowerId,
    activeMetaSlaFeatIds
  });

  const handleToggleModifier = (mod: QuickcastModifierToggle): void => {
    setActiveModifierIds((prev) => {
      const exists = prev.includes(mod.id);
      if (exists) {
        return prev.filter((id) => id !== mod.id);
      }
      const base = isSpontaneousModifierKind(mod.kind) ? prev.filter((id) => !id.startsWith('spontaneous:')) : prev;
      return [...base, mod.id];
    });
  };

  const handleToggleClass = (classId: string, expanded: boolean): void => {
    setCollapsedClassIds((prev) => {
      if (expanded) {
        return prev.filter((id) => id !== classId);
      }
      return prev.includes(classId) ? prev : [...prev, classId];
    });
  };

  const handleCastTile = (tile: QuickcastSpellTile, casterId: EntityId): void => {
    const live = getGameState() ?? state;
    initiateSpellCastFromUI(live, casterId, {
      classId: tile.classId,
      spellId: tile.spellId,
      slotId: tile.slotId,
      spellLevel: tile.effectiveSlotLevel,
      convertedSpellId: tile.convertedSpellId,
      metamagicFeatIds: tile.metamagicFeatIds
    });
  };

  const handleTriggerIncarnumAbility = (effectId: string, abilityName: string): void => {
    const live = getGameState() ?? state;
    setGameState(closeCartridgeModal(live));
    queuePlayerIntent({
      type: IntentType.UseAbility,
      entityId: playerId,
      effectId,
      abilityName
    });
    markAllDomainsDirty();
  };

  const handleAdjustAugmentPp = (powerId: string, delta: number, maxAug: number): void => {
    setAugmentPpByPowerId((prev) => {
      const cur = prev[powerId] ?? 0;
      const nextVal = Math.max(0, Math.min(maxAug, cur + delta));
      return { ...prev, [powerId]: nextVal };
    });
  };

  const handleCastPsionicTile = (tile: QuickcastPsionicTile): void => {
    const live = getGameState() ?? state;
    initiatePsionicAbilityFromUI(live, playerId, tile.effectId, tile.powerName);
  };

  const handleCastBreathTile = (tile: QuickcastBreathModeTile): void => {
    const live = getGameState() ?? state;
    initiatePoolAbilityFromUI(live, playerId, buildPoolEffectId(tile.poolId), tile.name);
  };

  const handleToggleMetaBreath = (toggle: QuickcastMetaBreathToggle): void => {
    const live = getGameState() ?? state;
    initiatePoolAbilityFromUI(live, playerId, buildPoolEffectId(toggle.togglePoolId), toggle.name, {
      keepModalOpen: true
    });
  };

  const handleToggleMetaSla = (toggle: QuickcastMetaSlaToggle): void => {
    setActiveMetaSlaFeatIds((prev) =>
      prev.includes(toggle.featId) ? prev.filter((id) => id !== toggle.featId) : [...prev, toggle.featId]
    );
  };

  const handleCastSlaTile = (tile: QuickcastSlaTile): void => {
    const live = getGameState() ?? state;
    initiatePoolAbilityFromUI(live, playerId, tile.effectId, tile.spellName);
  };

  const incarnum = model.incarnum;
  const psionics = model.psionics;
  const breath = model.breath;
  const sla = model.sla;
  const liveEssentiaMap: Record<string, number> = {};
  for (const r of incarnum?.receptacles ?? []) {
    liveEssentiaMap[r.meldId] = r.allocatedPoints;
  }
  const effectiveEssentia = draftEssentia ?? liveEssentiaMap;
  const draftAllocatedTotal = Object.values(effectiveEssentia).reduce((sum, n) => sum + n, 0);
  const draftRemainingEssentia = Math.max(0, (incarnum?.totalEssentia ?? 0) - draftAllocatedTotal);
  const essentiaChanged =
    incarnum !== undefined &&
    incarnum.receptacles.some((r) => (effectiveEssentia[r.meldId] ?? 0) !== r.allocatedPoints);

  const handleAdjustEssentia = (meldId: string, delta: number, capacity: number): void => {
    if (!incarnum) return;
    const current = effectiveEssentia[meldId] ?? 0;
    const nextVal = Math.max(0, Math.min(capacity, current + delta));
    const projectedTotal = draftAllocatedTotal - current + nextVal;
    if (projectedTotal > incarnum.totalEssentia) return;
    setDraftEssentia({ ...effectiveEssentia, [meldId]: nextVal });
  };

  const handleApplyEssentia = (): void => {
    if (!incarnum || !essentiaChanged) return;
    const effectId = `${CONSOLE_EFFECT_ID_PREFIX.ReallocatePoints}${DND35E_INCARNUM_KEY.EssentiaPoolId}=${JSON.stringify(effectiveEssentia)}`;
    setDraftEssentia(null);
    queuePlayerIntent({
      type: IntentType.UseAbility,
      entityId: playerId,
      effectId,
      abilityName: 'Reinvest Essentia'
    });
    markAllDomainsDirty();
  };

  return (
    <ModalShell
      title={
        psionics || breath || sla ? 'Quickcast Abilities' : incarnum ? 'Quickcast & Meldshaping' : 'Quickcast Spells'
      }
      subtitle={
        breath
          ? 'Dragon Breath Weapons, Meta-Breath, SLAs, Psionics & Meldshaping'
          : psionics && incarnum
            ? 'Spells, Psionics / PLAs & Essentia Reinvestment'
            : psionics
              ? 'Spells, Psionic Powers & Auto-Augmented PLAs'
              : sla
                ? 'Spells, Spell-Like Abilities & Meta-SLA'
                : incarnum
                  ? 'Spells, Metamagic & Swift Essentia Reinvestment'
                  : 'Metamagic & Spontaneous Casting'
      }
      size="lg"
      showHelpHint
      onClose={handleClose}
    >
      <div className="ui-dnd-sheet-body">
        {model.modifiers.length > 0 ? (
          <div className="ui-dnd-quickcast-tray" role="group" aria-label="Spellcasting modifiers">
            {model.modifiers.map((mod) => (
              <Chip
                key={mod.id}
                active={mod.isActive}
                title={`${mod.label} (${mod.shortBadge})`}
                onClick={() => handleToggleModifier(mod)}
              >
                {`[${mod.shortBadge}] ${mod.label.replace(/^Spontaneous:\s*/i, '').replace(/ Spell$/i, '')}`}
              </Chip>
            ))}
          </div>
        ) : null}

        {model.sections.length === 0 && !incarnum && !psionics && !breath && !sla ? (
          <div className="ui-dnd-card__sub">
            No active spellcasting classes, spell-like abilities, breath weapons, psionics, or shaped soulmelds.
          </div>
        ) : (
          <div className="ui-dnd-card-list">
            {sla ? (
              <Accordion
                key="__sla__"
                title="SPELL-LIKE ABILITIES & META-SLA"
                badge={<Badge tone="info">{`${sla.tiles.length} SLA(s)`}</Badge>}
                expanded={!sla.isCollapsed}
                onToggle={(expanded) => handleToggleClass('__sla__', expanded)}
              >
                <div className="ui-dnd-card-list">
                  {sla.metaToggles.length > 0 ? (
                    <div className="ui-dnd-quickcast-tray" role="group" aria-label="Meta-SLA Feats">
                      {sla.metaToggles.map((mt) => (
                        <Chip
                          key={mt.featId}
                          active={mt.isActive}
                          title={`${mt.name}: +${mt.effectiveLevelBump} CL cap bump (${mt.usesPerDayPerAbility}/day per SLA)`}
                          onClick={() => handleToggleMetaSla(mt)}
                        >
                          {`${mt.isActive ? '☑' : '☐'} ${mt.name}`}
                        </Chip>
                      ))}
                    </div>
                  ) : null}
                  <div className="ui-dnd-quickcast-tiles">
                    {sla.tiles.map((tile) => (
                      <button
                        key={tile.effectId}
                        type="button"
                        disabled={tile.isDisabled}
                        title={`${tile.spellName} (Lv ${tile.baseLevel}, CL ${tile.casterLevel}, DC ${tile.saveDc}, ${tile.actionCost}, Range: ${tile.rangeLabel})${tile.blockedReason ? ` — ${tile.blockedReason}` : ''}`}
                        className={`ui-dnd-quickcast-tile ui-dnd-quickcast-tile--${tile.school}`}
                        onClick={() => handleCastSlaTile(tile)}
                      >
                        <span aria-hidden="true">{SCHOOL_GLYPHS[tile.school] ?? '✨'}</span>
                        <span>{`${tile.spellName} (DC ${tile.saveDc})`}</span>
                        <span className="ui-dnd-quickcast-count">
                          {tile.isUnlimited ? '∞' : `${tile.remainingUses}/${tile.maxUses}`}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </Accordion>
            ) : null}
            {breath ? (
              <Accordion
                key="__breath__"
                title="BREATH WEAPONS & META-BREATH"
                badge={
                  <Badge tone={breath.cooldownRemainingRounds > 0 ? 'warning' : 'success'}>
                    {breath.cooldownRemainingRounds > 0
                      ? `Recharge: ${breath.cooldownRemainingRounds} rd(s)`
                      : 'Breath Ready'}
                  </Badge>
                }
                expanded={!breath.isCollapsed}
                onToggle={(expanded) => handleToggleClass('__breath__', expanded)}
              >
                <div className="ui-dnd-card-list">
                  {breath.metaToggles.length > 0 ? (
                    <div className="ui-dnd-quickcast-tray" role="group" aria-label="Meta-Breath Feats">
                      {breath.metaToggles.map((mt) => (
                        <Chip
                          key={mt.featId}
                          active={mt.isActive}
                          disabled={!mt.canAffordFree}
                          title={`${mt.name}: ${Math.round(mt.damageMultiplier * 100)}% damage${mt.ongoingDamageDice ? ` + ${mt.ongoingDamageDice}/rd burn & entangle` : ''}${mt.extraCooldownRounds > 0 ? ` (+${mt.extraCooldownRounds} cd)` : ''}`}
                          onClick={() => handleToggleMetaBreath(mt)}
                        >
                          {`${mt.isActive ? '☑' : '☐'} ${mt.name} (Free)`}
                        </Chip>
                      ))}
                    </div>
                  ) : null}
                  <div className="ui-dnd-quickcast-tiles">
                    {breath.modes.map((mode) => (
                      <button
                        key={mode.modeId}
                        type="button"
                        disabled={mode.isDisabled}
                        title={`${mode.name} (${mode.rangeFt} ft ${mode.shape}, ${mode.damageLabel}, ${mode.saveType.toUpperCase()} DC ${mode.saveDc}, Recharge ${mode.rechargeDice})`}
                        className="ui-dnd-quickcast-tile ui-dnd-quickcast-tile--evocation"
                        onClick={() => handleCastBreathTile(mode)}
                      >
                        <span aria-hidden="true">🐉</span>
                        <span>{`${mode.name} (${mode.rangeFt}ft ${mode.shape} • ${mode.damageLabel} • DC ${mode.saveDc})`}</span>
                        <span className="ui-dnd-quickcast-count">
                          {breath.cooldownRemainingRounds > 0
                            ? `CD ${breath.cooldownRemainingRounds}r`
                            : mode.isUnlimited
                              ? '∞'
                              : `${mode.remainingUses}/${mode.maxUses}`}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </Accordion>
            ) : null}
            {psionics ? (
              <Accordion
                key="__psionics__"
                title="PSIONICS & PSI-LIKE ABILITIES"
                badge={
                  <Badge tone="info">
                    {`PP ${psionics.powerPointsCurrent}/${psionics.powerPointsMax} • ML ${psionics.manifesterLevel}${psionics.psionicFocusMax > 0 ? ` • Focus ${psionics.psionicFocusCurrent}/${psionics.psionicFocusMax}` : ''}`}
                  </Badge>
                }
                expanded={!psionics.isCollapsed}
                onToggle={(expanded) => handleToggleClass('__psionics__', expanded)}
              >
                <div className="ui-dnd-card-list">
                  {psionics.plaTiles.length > 0 ? (
                    <>
                      <div className="ui-dnd-card__sub">Psi-Like Abilities (Auto-Augmented to Manifester Level)</div>
                      {psionics.plaTiles.map((tile) => (
                        <div key={tile.effectId} className="ui-dnd-card">
                          <div className="ui-dnd-card__row">
                            <button
                              type="button"
                              disabled={tile.isDisabled}
                              title={`${tile.powerName} (${tile.discipline} Lv ${tile.level}, ${tile.actionCost}, ML ${tile.manifesterLevel}, DC ${tile.saveDc}${tile.augmentationSummary ? `, Auto-Aug: ${tile.augmentationSummary}` : ''})`}
                              className="ui-dnd-quickcast-tile ui-dnd-quickcast-tile--divination"
                              onClick={() => handleCastPsionicTile(tile)}
                            >
                              <span aria-hidden="true">{DISCIPLINE_GLYPHS[tile.discipline] ?? '🧠'}</span>
                              <span>{`${tile.powerName} (DC ${tile.saveDc})`}</span>
                              <span className="ui-dnd-quickcast-count">{`${tile.remainingUses}/${tile.maxUses}`}</span>
                            </button>
                            {tile.xpCost > 0 ? <Badge tone="warning">{`${tile.xpCost} XP`}</Badge> : null}
                            {tile.canAugment ? (
                              <div className="ui-dnd-list-row__actions" aria-label={`Augment PLA ${tile.powerName}`}>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={tile.augmentPp <= 0}
                                  onClick={() => handleAdjustAugmentPp(tile.powerId, -1, tile.maxAugmentPp)}
                                >
                                  −
                                </Button>
                                <Badge tone="neutral">{`+${tile.augmentPp} Aug`}</Badge>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={tile.augmentPp >= tile.maxAugmentPp}
                                  onClick={() => handleAdjustAugmentPp(tile.powerId, 1, tile.maxAugmentPp)}
                                >
                                  +
                                </Button>
                              </div>
                            ) : null}
                          </div>
                        </div>
                      ))}
                    </>
                  ) : null}
                  {psionics.manifestedTiles.length > 0 ? (
                    <>
                      <div className="ui-dnd-card__sub">Psionic Powers (Manifest via Power Points)</div>
                      {psionics.manifestedTiles.map((tile) => {
                        const totalPp = tile.basePpCost + tile.augmentPp;
                        return (
                          <div key={tile.powerId} className="ui-dnd-card">
                            <div className="ui-dnd-card__row">
                              <button
                                type="button"
                                disabled={tile.isDisabled}
                                title={`${tile.powerName} (Lv ${tile.level}, ${totalPp} PP, ML ${tile.manifesterLevel}, DC ${tile.saveDc}${tile.augmentationSummary ? ` • ${tile.augmentationSummary}` : ''})`}
                                className="ui-dnd-quickcast-tile ui-dnd-quickcast-tile--divination"
                                onClick={() => handleCastPsionicTile(tile)}
                              >
                                <span aria-hidden="true">{DISCIPLINE_GLYPHS[tile.discipline] ?? '🧠'}</span>
                                <span>{`${tile.powerName} (DC ${tile.saveDc})`}</span>
                                <span className="ui-dnd-quickcast-count">{`${totalPp} PP`}</span>
                              </button>
                              {tile.xpCost > 0 ? <Badge tone="warning">{`${tile.xpCost} XP`}</Badge> : null}
                              {tile.canAugment ? (
                                <div className="ui-dnd-list-row__actions" aria-label={`Augment ${tile.powerName}`}>
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    disabled={tile.augmentPp <= 0}
                                    onClick={() => handleAdjustAugmentPp(tile.powerId, -1, tile.maxAugmentPp)}
                                  >
                                    −
                                  </Button>
                                  <Badge tone="neutral">{`+${tile.augmentPp} Aug`}</Badge>
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    disabled={tile.augmentPp >= tile.maxAugmentPp}
                                    onClick={() => handleAdjustAugmentPp(tile.powerId, 1, tile.maxAugmentPp)}
                                  >
                                    +
                                  </Button>
                                </div>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </>
                  ) : null}
                </div>
              </Accordion>
            ) : null}
            {incarnum ? (
              <Accordion
                key="__incarnum__"
                title="INCARNUM & ESSENTIA"
                badge={<Badge tone="info">{`Essentia ${draftRemainingEssentia}/${incarnum.totalEssentia} Free`}</Badge>}
                expanded={!incarnum.isCollapsed}
                onToggle={(expanded) => handleToggleClass('__incarnum__', expanded)}
              >
                <div className="ui-dnd-card-list">
                  {incarnum.receptacles.map((rec) => {
                    const val = effectiveEssentia[rec.meldId] ?? 0;
                    const tp = rec.teleportAction;
                    return (
                      <div key={rec.meldId} className="ui-dnd-card">
                        <div className="ui-dnd-card__row">
                          <span className="ui-dnd-card__title">
                            {`${rec.meldName}${rec.boundChakraLabel ? ` [${rec.boundChakraLabel}]` : ''}`}
                          </span>
                          <div className="ui-dnd-list-row__actions">
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={val <= 0 || !incarnum.canReallocateThisRound || !incarnum.canAffordSwift}
                              onClick={() => handleAdjustEssentia(rec.meldId, -1, rec.capacity)}
                            >
                              −
                            </Button>
                            <Badge tone="neutral">{`${val}/${rec.capacity}`}</Badge>
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={
                                val >= rec.capacity ||
                                draftRemainingEssentia <= 0 ||
                                !incarnum.canReallocateThisRound ||
                                !incarnum.canAffordSwift
                              }
                              onClick={() => handleAdjustEssentia(rec.meldId, 1, rec.capacity)}
                            >
                              +
                            </Button>
                            {tp ? (
                              <button
                                type="button"
                                disabled={tp.isDisabled}
                                title={`${tp.name} (${tp.actionCost}, ${tp.rangeFt} ft)`}
                                className="ui-dnd-quickcast-tile ui-dnd-quickcast-tile--conjuration"
                                onClick={() => handleTriggerIncarnumAbility(tp.effectId, tp.name)}
                              >
                                <span aria-hidden="true">🌀</span>
                                <span>{`${tp.name} (${tp.rangeFt} ft)`}</span>
                                <span className="ui-dnd-quickcast-count">{tp.actionCost}</span>
                              </button>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  <div className="ui-dnd-card__row">
                    <span className="ui-dnd-card__sub">
                      {!incarnum.canReallocateThisRound
                        ? 'Essentia already reinvested this round.'
                        : !incarnum.canAffordSwift
                          ? 'Requires a Swift Action to reinvest Essentia.'
                          : 'Adjust receptacles and apply as a Swift Action.'}
                    </span>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!essentiaChanged || !incarnum.canReallocateThisRound || !incarnum.canAffordSwift}
                      onClick={handleApplyEssentia}
                    >
                      Apply Essentia (Swift)
                    </Button>
                  </div>
                </div>
              </Accordion>
            ) : null}
            {model.sections.map((sec) => (
              <Accordion
                key={sec.classId}
                title={sec.className.toUpperCase()}
                badge={<Badge tone="info">{sec.castingMode}</Badge>}
                expanded={!sec.isCollapsed}
                onToggle={(expanded) => handleToggleClass(sec.classId, expanded)}
              >
                {sec.rows.length === 0 ? (
                  <div className="ui-dnd-card__sub">
                    No castable spells available (Rest or Memorize in Spellbook [B]).
                  </div>
                ) : (
                  sec.rows.map((row) => (
                    <div key={row.spellLevel} className="ui-dnd-quickcast-level-row">
                      <div className="ui-dnd-quickcast-level-badge" aria-label={`Spell level ${row.spellLevel}`}>
                        {row.spellLevel}
                      </div>
                      <div className="ui-dnd-quickcast-tiles">
                        {row.tiles.map((tile) => {
                          const countLabel = tile.remainingCount < 0 ? '∞' : `${tile.remainingCount}`;
                          const metaSuffix =
                            tile.metamagicFeatIds.length > 0 ? ` • Modifiers: ${tile.metamagicFeatIds.join(', ')}` : '';
                          const title = `${tile.spellName} (Lv ${tile.effectiveSlotLevel}, DC ${tile.saveDc}, Range: ${tile.rangeLabel}, Rem: ${countLabel})${metaSuffix}`;
                          return (
                            <button
                              key={`${tile.classId}_${tile.spellId}_${tile.slotId ?? tile.effectiveSlotLevel}_${tile.convertedSpellId ?? ''}`}
                              type="button"
                              disabled={tile.isDisabled}
                              title={title}
                              className={`ui-dnd-quickcast-tile ui-dnd-quickcast-tile--${tile.school}`}
                              onClick={() => handleCastTile(tile, playerId)}
                            >
                              <span aria-hidden="true">{SCHOOL_GLYPHS[tile.school] ?? '✨'}</span>
                              <span>{tile.spellName}</span>
                              <span className="ui-dnd-quickcast-count">{countLabel}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))
                )}
              </Accordion>
            ))}
          </div>
        )}
      </div>
    </ModalShell>
  );
}
