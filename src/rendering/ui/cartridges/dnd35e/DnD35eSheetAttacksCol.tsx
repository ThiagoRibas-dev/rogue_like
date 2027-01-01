/**
 * @file D&D 3.5e Character Sheet Column 2:
 * Attacks & Weapons, Combat Maneuvers, Abilities & Resource Pools, and Tactical Stances.
 */

import type { JSX } from 'preact';
import { getComponent } from '../../../../core/ecs/ecs_core.ts';
import { getGameState, queuePlayerIntent, setGameState } from '../../../../core/game-loop.ts';
import { markAllDomainsDirty } from '../../../../core/presentation_queue.ts';
import type { evaluateDnD35eEntityDAG } from '../../../../rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import {
  getNextCounterspellReactionTrigger,
  getNextDeclarativeReactionTrigger,
  getNextReactionMode,
  getNextReactionTrigger,
  resolveEffectivePoolReactionPolicy,
  STATUS_REACTION_POLICY_PREFIX
} from '../../../../rulesets/dnd35e/combat/immediate_reactions.ts';
import { computeActorInitiatorLevel } from '../../../../rulesets/dnd35e/combat/initiator.ts';
import {
  MARTIAL_RECOVERY_POLICY_UNITS,
  resolveDeckRecoveryMode
} from '../../../../rulesets/dnd35e/combat/maneuver_recovery.ts';
import { resolveActiveMartialStanceDefinitions } from '../../../../rulesets/dnd35e/combat/maneuver_stance_helpers.ts';
import {
  DND35E_MANEUVER_KEY,
  DND35E_PSIONICS_KEY
} from '../../../../rulesets/dnd35e/constants/protocol_keys.constants.ts';
import {
  collectActorPsiLikeAbilities,
  resolvePsionicPowerScale
} from '../../../../rulesets/dnd35e/magic/psionics_scaling.ts';
import { resolveEffectiveResistanceAgainstEffect } from '../../../../rulesets/dnd35e/magic/resistance_resolver.ts';
import { aggregateProgressionChassis } from '../../../../rulesets/dnd35e/progression.ts';
import {
  findActorResourcePoolDescriptor,
  findSystemResourcePoolDescriptor,
  resolveResourcePoolActionCost
} from '../../../../rulesets/dnd35e/progression/ledger_resource_pools.ts';
import { SIZE_METRICS } from '../../../../rulesets/dnd35e/spatial/grid_geometry.ts';
import { getDnD35EntityData } from '../../../../rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../../rulesets/dnd35e/types/dnd35e_system.types.ts';
import { DnD35UIAdapter } from '../../../../rulesets/dnd35e/ui/dnd35e_ui_adapter.ts';
import {
  ComponentType,
  type DelayedDamageBufferComponent,
  type ImmediateReactionPolicyMode,
  type ImmediateReactionTrigger,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TacticalDeckComponent,
  type TacticalDoctrineComponent
} from '../../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../../types/game-state.types.ts';
import { IntentType } from '../../../../types/intents/intent.enum.ts';
import type { UICharacterSheetModel } from '../../../../types/ui_adapter.types.ts';
import { closeCartridgeModal } from '../../cartridge_ui_registry.ts';
import { applyDoctrineUpdate, toggleDnD35eActorStance } from '../../dnd35e_doctrine_actions.ts';
import { Button } from '../../primitives/Button.tsx';
import { Chip } from '../../primitives/DataDisplay.tsx';
import { DnD35eSheetIncarnumPanel } from './DnD35eSheetIncarnumPanel.tsx';

const MAX_QUICK_POWER_ATTACK = 5;
const SPELL_REACTION_POLICY_PREFIX = 'spell:';

const REACTION_TRIGGER_LABELS: Readonly<Record<ImmediateReactionTrigger, string>> = {
  off: 'React: Off',
  before_melee_attack: 'React: Melee',
  after_melee_hit: 'React: After Hit',
  before_any_attack: 'React: Any Atk',
  after_any_attack: 'React: After Atk',
  on_enemy_charge_attack: 'React: Charge',
  before_incoming_aoo: 'React: Incoming AoO',
  on_enemy_adjacent_move: 'React: Adj Move',
  on_enemy_provokes_aoo: 'React: Provokes AoO',
  on_enemy_spell_cast: 'React: Spell Cast',
  on_will_save: 'React: Will Save',
  on_fort_save: 'React: Fort Save',
  on_ref_save: 'React: Ref Save',
  on_any_save: 'React: Any Save',
  on_incoming_psionic_or_spell: 'React: Incoming Spell/Psi',
  on_lethal_hp_threshold: 'React: Lethal HP',
  on_skill_check: 'React: Skill Check'
};

const REACTION_MODE_LABELS: Readonly<Record<ImmediateReactionPolicyMode, string>> = {
  auto_trigger: 'Mode: Auto',
  auto_pause_prompt: 'Mode: Prompt',
  pre_arm_next_roll: 'Mode: Pre-Arm'
};

const BASELINE_STANCE_IDS: ReadonlySet<string> = new Set([
  'power_attack',
  'combat_expertise',
  'fighting_defensively',
  'total_defense',
  'two_handed_grip'
]);

const dndAdapter = new DnD35UIAdapter();

function formatSigned(val: number): string {
  return val >= 0 ? `+${val}` : `${val}`;
}

/** Props for `<DnD35eSheetAttacksCol />`. */
export interface DnD35eSheetAttacksColProps {
  readonly state: GameState;
  readonly playerId: EntityId;
  readonly evalResult: ReturnType<typeof evaluateDnD35eEntityDAG>;
  readonly sheetModel: UICharacterSheetModel;
}

/**
 * Column 2 of the D&D 3.5e Character Sheet: Attacks, Maneuvers, Pools & Stances.
 */
export function DnD35eSheetAttacksCol({
  state,
  playerId,
  evalResult,
  sheetModel
}: DnD35eSheetAttacksColProps): JSX.Element {
  const dndData = getDnD35EntityData(state, playerId);
  const sysContent = getDnD35SystemContent(state.campaign);
  const poolComp = getComponent(state, playerId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  const deckComp = getComponent(state, playerId, ComponentType.TacticalDeck) as TacticalDeckComponent | undefined;
  const delayedBuf = getComponent(state, playerId, ComponentType.DelayedDamageBuffer) as
    DelayedDamageBufferComponent | undefined;
  const doctrine = getComponent(state, playerId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;

  const conMod = evalResult?.dagResult.effectiveAbilityModifiers.con ?? 0;
  const strMod = evalResult?.dagResult.effectiveAbilityModifiers.str ?? 0;
  const chassis = aggregateProgressionChassis(dndData.tracks, conMod, dndData.levelAdjustment ?? 0);
  const specialSizeMod = SIZE_METRICS[dndData.sizeCategory ?? 'medium']?.specialSizeModifier ?? 0;

  const attackGroups = sheetModel.attackGroups ?? [];
  const maneuvers: ReadonlyArray<{ readonly name: string; readonly mod: number; readonly note: string }> = [
    { name: 'Trip', mod: strMod + specialSizeMod, note: 'provokes' },
    { name: 'Disarm', mod: chassis.totalBab + strMod, note: 'vs ATK' },
    { name: 'Sunder', mod: chassis.totalBab + strMod, note: '2x vs obj' },
    { name: 'Bull Rush', mod: strMod + specialSizeMod, note: 'push 5ft+' },
    { name: 'Grapple', mod: chassis.totalBab + strMod + specialSizeMod, note: 'hold/pin' }
  ];

  const pools = poolComp?.pools ?? {};
  const ppPool = pools[DND35E_PSIONICS_KEY.PowerPointsPoolId];
  const plaEntries = collectActorPsiLikeAbilities(dndData, sysContent);
  const activePoolKeys = Object.keys(pools).filter(
    (k) =>
      k !== DND35E_PSIONICS_KEY.PowerPointsPoolId &&
      !k.startsWith(DND35E_PSIONICS_KEY.PsiLikeAbilityPoolPrefix) &&
      (pools[k]?.max ?? 0) > 0
  );
  const resEval = resolveEffectiveResistanceAgainstEffect(state, playerId, 'psionic', {
    ...(evalResult
      ? {
          targetDndData: evalResult.dndData,
          targetModifiers: evalResult.statModifiers,
          targetSelfTags: evalResult.selfTags
        }
      : {})
  });
  const hasPsionicsPanel =
    plaEntries.length > 0 ||
    (ppPool?.max ?? 0) > 0 ||
    resEval.rawPr > 0 ||
    Object.keys(dndData.knownPsionicPowersByClass ?? {}).length > 0;
  const hasSpellbook = Object.keys(dndData.spellbooksByClass ?? {}).length > 0;
  const csPolicy = doctrine?.reactionPolicies?.['counterspell'];
  const curCsTrigger: ImmediateReactionTrigger = csPolicy?.enabled ? csPolicy.trigger : 'off';

  const isFightingDefensively = doctrine?.fightingDefensively ?? false;
  const isTotalDefense = doctrine?.totalDefense ?? false;
  const powerAttackVal = doctrine?.powerAttackAmount ?? 0;
  const hotbarModel = dndAdapter.getHotbarData({ state, entityId: playerId });
  const extraStances = hotbarModel.stanceModes.filter((m) => !BASELINE_STANCE_IDS.has(m.id));
  const hasInitiatorState =
    deckComp !== undefined ||
    delayedBuf !== undefined ||
    (dndData.knownManeuvers?.length ?? 0) > 0 ||
    (dndData.knownStances?.length ?? 0) > 0;
  const initiatorLevel = hasInitiatorState ? computeActorInitiatorLevel(dndData, sysContent ?? undefined) : 0;
  const activeMartialStanceDefs = resolveActiveMartialStanceDefinitions(state, playerId, sysContent ?? undefined);
  const activeMartialStanceIds = doctrine?.activeStanceGroups?.[DND35E_MANEUVER_KEY.StanceGroupMartial] ?? [];
  const activeMartialStanceName =
    activeMartialStanceDefs.length > 0
      ? activeMartialStanceDefs.map((s) => s.name).join(' + ')
      : activeMartialStanceIds.length > 0
        ? activeMartialStanceIds.map((id) => id.replace(/_/g, ' ')).join(' + ')
        : 'None';

  const statusComp = getComponent(state, playerId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const activeDischargeWards = (statusComp?.activeEffects ?? []).filter(
    (eff) => eff.dischargePayload !== undefined && eff.duration > 0
  );
  const immediateSpellIds = Array.from(
    new Set(
      Object.values(dndData.spellbooksByClass ?? {}).flatMap((book) => [
        ...(book.preparedSlots ?? []).filter((s) => !s.expended && s.preparedSpellId).map((s) => s.preparedSpellId!),
        ...(book.castingMode === 'spontaneous' ? book.knownSpellIds : [])
      ])
    )
  ).filter((spellId) => {
    const def = sysContent?.spells?.[spellId];
    return def !== undefined && def.castingTime === 'immediate' && def.immediateReaction !== undefined;
  });

  const handleUsePool = (poolId: string, abilityName: string): void => {
    const live = getGameState() ?? state;
    setGameState(closeCartridgeModal(live));
    queuePlayerIntent({
      type: IntentType.UseAbility,
      entityId: playerId,
      effectId: `pool:${poolId}`,
      abilityName
    });
    markAllDomainsDirty();
  };

  const handleCyclePolicyMode = (
    policyKey: string,
    defaultTrigger: ImmediateReactionTrigger,
    curTrigger: ImmediateReactionTrigger,
    curMode: ImmediateReactionPolicyMode
  ): void => {
    const live = getGameState() ?? state;
    const liveDoc = getComponent(live, playerId, ComponentType.TacticalDoctrine) as
      TacticalDoctrineComponent | undefined;
    const existing = liveDoc?.reactionPolicies?.[policyKey];
    const nextMode = getNextReactionMode(curMode);
    const effectiveTrigger = curTrigger !== 'off' ? curTrigger : defaultTrigger;
    applyDoctrineUpdate(live, playerId, {
      reactionPolicies: {
        ...(liveDoc?.reactionPolicies ?? {}),
        [policyKey]: {
          enabled: existing?.enabled ?? effectiveTrigger !== 'off',
          trigger: existing?.trigger ?? effectiveTrigger,
          mode: nextMode,
          ...(nextMode === 'pre_arm_next_roll' ? { preArmed: existing?.preArmed ?? false } : {})
        }
      }
    });
    markAllDomainsDirty();
  };

  const handleTogglePreArm = (policyKey: string, fallbackTrigger: ImmediateReactionTrigger): void => {
    const live = getGameState() ?? state;
    const liveDoc = getComponent(live, playerId, ComponentType.TacticalDoctrine) as
      TacticalDoctrineComponent | undefined;
    const existing = liveDoc?.reactionPolicies?.[policyKey];
    const nextArmed = !(existing?.mode === 'pre_arm_next_roll' && existing.preArmed === true);
    const effectiveTrigger = existing?.trigger && existing.trigger !== 'off' ? existing.trigger : fallbackTrigger;
    applyDoctrineUpdate(live, playerId, {
      reactionPolicies: {
        ...(liveDoc?.reactionPolicies ?? {}),
        [policyKey]: {
          enabled: true,
          trigger: effectiveTrigger,
          mode: 'pre_arm_next_roll',
          preArmed: nextArmed
        }
      }
    });
    markAllDomainsDirty();
  };

  const handleCyclePoolReaction = (poolId: string, curTrigger: ImmediateReactionTrigger): void => {
    const live = getGameState() ?? state;
    const liveDoc = getComponent(live, playerId, ComponentType.TacticalDoctrine) as
      TacticalDoctrineComponent | undefined;
    const existing = liveDoc?.reactionPolicies?.[poolId];
    const nextTrigger = getNextReactionTrigger(curTrigger);
    applyDoctrineUpdate(live, playerId, {
      reactionPolicies: {
        ...(liveDoc?.reactionPolicies ?? {}),
        [poolId]: {
          ...(existing ?? {}),
          enabled: nextTrigger !== 'off',
          trigger: nextTrigger
        }
      }
    });
    markAllDomainsDirty();
  };

  const handleCycleCounterspell = (): void => {
    const live = getGameState() ?? state;
    const liveDoc = getComponent(live, playerId, ComponentType.TacticalDoctrine) as
      TacticalDoctrineComponent | undefined;
    const existing = liveDoc?.reactionPolicies?.['counterspell'];
    const nextTrigger = getNextCounterspellReactionTrigger(curCsTrigger);
    applyDoctrineUpdate(live, playerId, {
      reactionPolicies: {
        ...(liveDoc?.reactionPolicies ?? {}),
        counterspell: {
          ...(existing ?? {}),
          enabled: nextTrigger !== 'off',
          trigger: nextTrigger
        }
      }
    });
    markAllDomainsDirty();
  };

  const handleTriggerAbilityEffect = (effectId: string, abilityName: string): void => {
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

  const handleCyclePsionicReaction = (
    policyKey: string,
    curTrigger: ImmediateReactionTrigger,
    supportedTriggers: ReadonlyArray<ImmediateReactionTrigger>
  ): void => {
    const live = getGameState() ?? state;
    const liveDoc = getComponent(live, playerId, ComponentType.TacticalDoctrine) as
      TacticalDoctrineComponent | undefined;
    const existing = liveDoc?.reactionPolicies?.[policyKey];
    const nextTrigger = getNextDeclarativeReactionTrigger(curTrigger, supportedTriggers);
    applyDoctrineUpdate(live, playerId, {
      reactionPolicies: {
        ...(liveDoc?.reactionPolicies ?? {}),
        [policyKey]: {
          ...(existing ?? {}),
          enabled: nextTrigger !== 'off',
          trigger: nextTrigger
        }
      }
    });
    markAllDomainsDirty();
  };

  return (
    <div className="ui-dnd-col">
      <div className="ui-dnd-subbanner">Attacks</div>
      <div className="ui-dnd-card-list">
        {attackGroups.length === 0 ? (
          <div className="ui-dnd-card__sub">No active weapons equipped or natural attacks present.</div>
        ) : (
          attackGroups.map((grp, idx) => (
            <div key={`${grp.label}_${idx}`} className="ui-dnd-card">
              <div className="ui-dnd-card__row">
                <span className="ui-dnd-card__title">{grp.label}</span>
                <span className="ui-dnd-card__sub">{grp.subtitle}</span>
              </div>
              <div className="ui-dnd-card__row">
                <span className="ui-dnd-card__metric">{`ATK ${grp.attackBonuses}`}</span>
                <span className="ui-dnd-mono">{`${grp.damageFormula} (${grp.criticalProfile})`}</span>
              </div>
              {grp.riderNotes ? <div className="ui-dnd-card__sub">{grp.riderNotes}</div> : null}
            </div>
          ))
        )}
      </div>

      <div className="ui-dnd-subbanner">Maneuvers</div>
      <div className="ui-dnd-card-list">
        {maneuvers.map((m) => (
          <div key={m.name} className="ui-dnd-maneuver-row">
            <strong>{m.name}</strong>
            <span className="ui-dnd-card__metric">{formatSigned(m.mod)}</span>
            <span className="ui-dnd-card__sub">{`[${m.note}]`}</span>
          </div>
        ))}
      </div>

      {hasInitiatorState ? (
        <>
          <div className="ui-dnd-subbanner">Martial Initiator</div>
          <div className="ui-dnd-card-list">
            <div className="ui-dnd-card">
              <div className="ui-dnd-card__row">
                <span className="ui-dnd-card__title">{`Initiator Level ${initiatorLevel}`}</span>
                <span className="ui-dnd-card__sub">{`Stance: ${activeMartialStanceName}`}</span>
              </div>
              {delayedBuf ? (
                <div className="ui-dnd-card__row">
                  <span className="ui-dnd-card__metric">
                    {`Steely Resolve: ${delayedBuf.bufferedAmount} / ${delayedBuf.maxCapacity}`}
                  </span>
                  <span className="ui-dnd-card__sub">
                    {`Heal: ${delayedBuf.healPriority === 'buffer_first' ? 'Buffer First' : 'HP First'}`}
                  </span>
                </div>
              ) : null}
              {deckComp
                ? Object.values(deckComp.decks).map((deck) => {
                    const recoveryUnit = MARTIAL_RECOVERY_POLICY_UNITS[resolveDeckRecoveryMode(deck)];
                    const deckLabel = deck.ownerSourceId ?? deck.deckId;
                    const recoveryUi = recoveryUnit.buildManualRecoveryUiAction(deck, sysContent, deckLabel);
                    return (
                      <div key={deck.deckId} className="ui-dnd-card__row">
                        <span className="ui-dnd-card__sub">
                          {`${deckLabel} — Granted (${deck.grantedIds.length}): ${deck.grantedIds.map((id) => sysContent?.maneuvers?.[id]?.name ?? id).join(', ') || 'None'} | Withheld: ${deck.withheldIds.length} | Expended: ${deck.expendedIds.length}`}
                        </span>
                        {recoveryUi ? (
                          <Button
                            size="sm"
                            onClick={() => handleTriggerAbilityEffect(recoveryUi.effectId, `Recover ${deckLabel}`)}
                          >
                            Recover
                          </Button>
                        ) : null}
                      </div>
                    );
                  })
                : null}
              {deckComp
                ? Array.from(new Set(Object.values(deckComp.decks).flatMap((d) => d.grantedIds)))
                    .map((mId) => sysContent?.maneuvers?.[mId])
                    .filter(
                      (mDef) =>
                        mDef !== undefined && mDef.maneuverType === 'counter' && mDef.counterProfile !== undefined
                    )
                    .map((mDef) => {
                      if (!mDef?.counterProfile) return null;
                      const policyKey = `${DND35E_MANEUVER_KEY.EffectPrefixManeuver}${mDef.id}`;
                      const policy = doctrine?.reactionPolicies?.[policyKey];
                      const supported = mDef.counterProfile.triggerWindows as ReadonlyArray<ImmediateReactionTrigger>;
                      const defaultTrigger = supported[0] ?? 'before_melee_attack';
                      const curTrigger: ImmediateReactionTrigger = policy?.enabled ? policy.trigger : 'off';
                      const curMode: ImmediateReactionPolicyMode = policy?.mode ?? 'auto_trigger';
                      return (
                        <div key={policyKey} className="ui-dnd-card__row">
                          <span className="ui-dnd-card__title">{`Counter: ${mDef.name}`}</span>
                          <div className="ui-dnd-chip-row">
                            <Chip
                              active={curTrigger !== 'off'}
                              onClick={() => handleCyclePsionicReaction(policyKey, curTrigger, supported)}
                            >
                              {REACTION_TRIGGER_LABELS[curTrigger]}
                            </Chip>
                            {curTrigger !== 'off' ? (
                              <Chip
                                active={curMode !== 'auto_trigger'}
                                onClick={() => handleCyclePolicyMode(policyKey, defaultTrigger, curTrigger, curMode)}
                              >
                                {REACTION_MODE_LABELS[curMode]}
                              </Chip>
                            ) : null}
                            {curTrigger !== 'off' && curMode === 'pre_arm_next_roll' ? (
                              <Chip
                                active={policy?.preArmed === true}
                                onClick={() => handleTogglePreArm(policyKey, defaultTrigger)}
                              >
                                {policy?.preArmed === true ? 'Armed' : 'Arm Next'}
                              </Chip>
                            ) : null}
                          </div>
                        </div>
                      );
                    })
                : null}
            </div>
          </div>
        </>
      ) : null}

      <div className="ui-dnd-subbanner">Abilities &amp; Pools</div>
      <div className="ui-dnd-card-list">
        {activePoolKeys.length === 0 && !hasSpellbook ? (
          <div className="ui-dnd-card__sub">No daily pools or activated class abilities.</div>
        ) : (
          <>
            {activePoolKeys.map((poolId) => {
              const entry = pools[poolId];
              if (!entry) return null;
              const isImmediate = resolveResourcePoolActionCost(poolId, entry, sysContent) === 'immediate';
              const poolDesc =
                findActorResourcePoolDescriptor(dndData, poolId, sysContent) ??
                findSystemResourcePoolDescriptor(poolId, sysContent);
              const policy = resolveEffectivePoolReactionPolicy(
                poolDesc?.poolDesc.poolAction,
                doctrine?.reactionPolicies?.[poolId]
              );
              const curTrigger: ImmediateReactionTrigger = policy?.enabled ? policy.trigger : 'off';
              const curMode: ImmediateReactionPolicyMode = policy?.mode ?? 'auto_trigger';
              return (
                <div key={poolId} className="ui-dnd-card">
                  <div className="ui-dnd-card__row">
                    <span className="ui-dnd-card__title">{entry.label ?? poolId.replace(/_/g, ' ')}</span>
                    <span className="ui-dnd-mono">{`${entry.current} / ${entry.max}`}</span>
                    <div className="ui-dnd-chip-row">
                      <Button
                        size="sm"
                        disabled={entry.current <= 0}
                        onClick={() => handleUsePool(poolId, entry.label ?? poolId)}
                      >
                        Use
                      </Button>
                      {isImmediate ? (
                        <>
                          <Chip
                            active={curTrigger !== 'off'}
                            onClick={() => handleCyclePoolReaction(poolId, curTrigger)}
                          >
                            {REACTION_TRIGGER_LABELS[curTrigger]}
                          </Chip>
                          {curTrigger !== 'off' ? (
                            <Chip
                              active={curMode !== 'auto_trigger'}
                              onClick={() => handleCyclePolicyMode(poolId, 'before_melee_attack', curTrigger, curMode)}
                            >
                              {REACTION_MODE_LABELS[curMode]}
                            </Chip>
                          ) : null}
                          {curTrigger !== 'off' && curMode === 'pre_arm_next_roll' ? (
                            <Chip
                              active={policy?.preArmed === true}
                              onClick={() => handleTogglePreArm(poolId, curTrigger)}
                            >
                              {policy?.preArmed === true ? 'Armed' : 'Arm Next'}
                            </Chip>
                          ) : null}
                        </>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
            {hasSpellbook ? (
              <div className="ui-dnd-card">
                <div className="ui-dnd-card__row">
                  <span className="ui-dnd-card__title">Counterspell (Immediate)</span>
                  <div className="ui-dnd-chip-row">
                    <Chip
                      active={curCsTrigger === 'on_enemy_spell_cast'}
                      title="Counter hostile spells via Immediate Action + Spellcraft (DC 15 + spell level)."
                      onClick={handleCycleCounterspell}
                    >
                      {REACTION_TRIGGER_LABELS[curCsTrigger]}
                    </Chip>
                    {curCsTrigger !== 'off' ? (
                      <Chip
                        active={(csPolicy?.mode ?? 'auto_trigger') !== 'auto_trigger'}
                        onClick={() =>
                          handleCyclePolicyMode(
                            'counterspell',
                            'on_enemy_spell_cast',
                            curCsTrigger,
                            csPolicy?.mode ?? 'auto_trigger'
                          )
                        }
                      >
                        {REACTION_MODE_LABELS[csPolicy?.mode ?? 'auto_trigger']}
                      </Chip>
                    ) : null}
                    {curCsTrigger !== 'off' && csPolicy?.mode === 'pre_arm_next_roll' ? (
                      <Chip
                        active={csPolicy.preArmed === true}
                        onClick={() => handleTogglePreArm('counterspell', 'on_enemy_spell_cast')}
                      >
                        {csPolicy.preArmed === true ? 'Armed' : 'Arm Next'}
                      </Chip>
                    ) : null}
                  </div>
                </div>
              </div>
            ) : null}
            {activeDischargeWards.map((eff) => {
              const bareId = eff.effectId.startsWith('spell:') ? eff.effectId.slice('spell:'.length) : eff.effectId;
              const policyKey = `${STATUS_REACTION_POLICY_PREFIX}${bareId}`;
              const policy = doctrine?.reactionPolicies?.[policyKey];
              const defaultTrigger = eff.dischargePayload?.triggerWindows[0] ?? 'on_any_save';
              const curTrigger: ImmediateReactionTrigger =
                policy?.enabled === false ? 'off' : (policy?.trigger ?? defaultTrigger);
              const curMode: ImmediateReactionPolicyMode = policy?.mode ?? 'auto_trigger';
              const isPreArmed = curMode === 'pre_arm_next_roll' && policy?.preArmed === true;
              return (
                <div key={policyKey} className="ui-dnd-card">
                  <div className="ui-dnd-card__row">
                    <span className="ui-dnd-card__title">{`Ward: ${eff.displayName ?? eff.effectId}`}</span>
                    <div className="ui-dnd-chip-row">
                      <Chip
                        active={curMode !== 'auto_trigger'}
                        onClick={() => handleCyclePolicyMode(policyKey, defaultTrigger, curTrigger, curMode)}
                      >
                        {REACTION_MODE_LABELS[curMode]}
                      </Chip>
                      <Chip
                        active={isPreArmed}
                        title="Pre-arm this discharge ward to fire automatically on your very next matching roll."
                        onClick={() => handleTogglePreArm(policyKey, defaultTrigger)}
                      >
                        {isPreArmed ? 'Pre-Armed' : 'Pre-Arm Next Roll'}
                      </Chip>
                    </div>
                  </div>
                </div>
              );
            })}
            {immediateSpellIds.map((spellId) => {
              const spellDef = sysContent?.spells?.[spellId];
              if (!spellDef?.immediateReaction) return null;
              const policyKey = `${SPELL_REACTION_POLICY_PREFIX}${spellId}`;
              const policy = doctrine?.reactionPolicies?.[policyKey];
              const supported = spellDef.immediateReaction.triggerWindows;
              const defaultTrigger = supported[0] ?? 'on_lethal_hp_threshold';
              const curTrigger: ImmediateReactionTrigger = policy?.enabled ? policy.trigger : 'off';
              const curMode: ImmediateReactionPolicyMode = policy?.mode ?? 'auto_trigger';
              return (
                <div key={policyKey} className="ui-dnd-card">
                  <div className="ui-dnd-card__row">
                    <span className="ui-dnd-card__title">{`Spell: ${spellDef.name} (Immediate)`}</span>
                    <div className="ui-dnd-chip-row">
                      <Chip
                        active={curTrigger !== 'off'}
                        onClick={() => handleCyclePsionicReaction(policyKey, curTrigger, supported)}
                      >
                        {REACTION_TRIGGER_LABELS[curTrigger]}
                      </Chip>
                      {curTrigger !== 'off' ? (
                        <Chip
                          active={curMode !== 'auto_trigger'}
                          onClick={() => handleCyclePolicyMode(policyKey, defaultTrigger, curTrigger, curMode)}
                        >
                          {REACTION_MODE_LABELS[curMode]}
                        </Chip>
                      ) : null}
                      {curTrigger !== 'off' && curMode === 'pre_arm_next_roll' ? (
                        <Chip
                          active={policy?.preArmed === true}
                          onClick={() => handleTogglePreArm(policyKey, defaultTrigger)}
                        >
                          {policy?.preArmed === true ? 'Armed' : 'Arm Next'}
                        </Chip>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
          </>
        )}
      </div>

      <DnD35eSheetIncarnumPanel state={state} playerId={playerId} />

      {hasPsionicsPanel ? (
        <>
          <div className="ui-dnd-subbanner">Psionics &amp; Psi-Like Abilities</div>
          <div className="ui-dnd-card-list">
            <div className="ui-dnd-card">
              <div className="ui-dnd-card__row">
                <span className="ui-dnd-card__title">
                  {`Power Points ${ppPool?.current ?? 0} / ${ppPool?.max ?? 0}`}
                </span>
                <span className="ui-dnd-mono">
                  {`PR ${resEval.rawPr}${resEval.transparencyActive ? ' (SR ↔ PR Transparency)' : ''}`}
                </span>
              </div>
            </div>
            {plaEntries.map((pla) => {
              const powerDef = sysContent?.psionicPowers?.[pla.powerId];
              if (!powerDef) return null;
              const scale = resolvePsionicPowerScale(dndData, powerDef, { isPsiLikeAbility: true });
              const poolKey = `${DND35E_PSIONICS_KEY.PsiLikeAbilityPoolPrefix}${pla.powerId}`;
              const poolEntry = pools[poolKey];
              const rem = poolEntry?.current ?? pla.usesPerDay;
              const maxU = poolEntry?.max ?? pla.usesPerDay;
              const reaction = powerDef.immediateReaction;
              const policy = doctrine?.reactionPolicies?.[poolKey];
              const curTrigger: ImmediateReactionTrigger = policy?.enabled ? policy.trigger : 'off';
              return (
                <div key={poolKey} className="ui-dnd-card">
                  <div className="ui-dnd-card__row">
                    <span className="ui-dnd-card__title">
                      {`${powerDef.name} (ML ${scale.manifesterLevel}, DC ${scale.saveDc})`}
                    </span>
                    <span className="ui-dnd-mono">{`${rem} / ${maxU}`}</span>
                    <div className="ui-dnd-chip-row">
                      <Button
                        size="sm"
                        disabled={rem <= 0}
                        onClick={() => handleTriggerAbilityEffect(poolKey, powerDef.name)}
                      >
                        Use
                      </Button>
                      {reaction ? (
                        <>
                          <Chip
                            active={curTrigger !== 'off'}
                            onClick={() => handleCyclePsionicReaction(poolKey, curTrigger, reaction.triggerWindows)}
                          >
                            {REACTION_TRIGGER_LABELS[curTrigger]}
                          </Chip>
                          {curTrigger !== 'off' ? (
                            <Chip
                              active={(policy?.mode ?? 'auto_trigger') !== 'auto_trigger'}
                              onClick={() =>
                                handleCyclePolicyMode(
                                  poolKey,
                                  reaction.triggerWindows[0] ?? 'on_will_save',
                                  curTrigger,
                                  policy?.mode ?? 'auto_trigger'
                                )
                              }
                            >
                              {REACTION_MODE_LABELS[policy?.mode ?? 'auto_trigger']}
                            </Chip>
                          ) : null}
                          {curTrigger !== 'off' && policy?.mode === 'pre_arm_next_roll' ? (
                            <Chip
                              active={policy.preArmed === true}
                              onClick={() => handleTogglePreArm(poolKey, reaction.triggerWindows[0] ?? 'on_will_save')}
                            >
                              {policy.preArmed === true ? 'Armed' : 'Arm Next'}
                            </Chip>
                          ) : null}
                        </>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      ) : null}

      <div className="ui-dnd-subbanner">Tactical Stances</div>
      <div className="ui-dnd-chip-row">
        <Chip
          active={powerAttackVal > 0}
          onClick={() => {
            const live = getGameState() ?? state;
            const nextVal = powerAttackVal >= MAX_QUICK_POWER_ATTACK ? 0 : powerAttackVal + 1;
            applyDoctrineUpdate(live, playerId, { powerAttackAmount: nextVal });
            markAllDomainsDirty();
          }}
        >
          {`Power Attack (${powerAttackVal > 0 ? `-${powerAttackVal}/+${powerAttackVal}` : '0'})`}
        </Chip>
        <Chip
          active={isFightingDefensively}
          onClick={() => {
            const live = getGameState() ?? state;
            applyDoctrineUpdate(live, playerId, { fightingDefensively: !isFightingDefensively });
            markAllDomainsDirty();
          }}
        >
          {`Fight Defensive (${isFightingDefensively ? 'ON' : '-4/+2'})`}
        </Chip>
        <Chip
          active={isTotalDefense}
          onClick={() => {
            const live = getGameState() ?? state;
            applyDoctrineUpdate(live, playerId, { totalDefense: !isTotalDefense });
            markAllDomainsDirty();
          }}
        >
          {`Total Defense (${isTotalDefense ? 'ON' : '+4 AC'})`}
        </Chip>
        {extraStances.map((mode) => (
          <Chip
            key={mode.id}
            active={mode.isActive}
            title={mode.tooltipText}
            onClick={() => {
              const live = getGameState() ?? state;
              toggleDnD35eActorStance(live, playerId, mode.id, hotbarModel.stanceModes);
              markAllDomainsDirty();
            }}
          >
            {`${mode.label}${mode.isActive ? ' (ON)' : ''}`}
          </Chip>
        ))}
      </div>
    </div>
  );
}
