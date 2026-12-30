/**
 * @file Single-Point-of-Control registry inverting `IntentType.UseAbility` and targeting-verb
 * dispatch for the `dnd35e` Cartridge (`dnd35e_turn_budget.ts` + `dnd35e_ruleset.ts`).
 */

import type { DnD35eUseAbilityHandler } from './ability_handler.types.ts';
import {
  bindVestigeHandler,
  disobeyVestigeHandler,
  shadowMysteryHandler,
  suppressVestigeSignHandler,
  truenameUtteranceHandler,
  useVestigeAbilityHandler
} from './ability_handlers_alt_magic.ts';
import {
  chargeUseAbilityHandler,
  harrierHarryHandler,
  martialManeuverHandler,
  recoverDeckHandler,
  recoverManeuverHandler,
  specialAttackUseAbilityHandler,
  tacticalToggleHandler
} from './ability_handlers_combat.ts';
import {
  channelSpellUseHandler,
  dismissEffectHandler,
  spellAbilityUseHandler,
  spellStateControlHandler
} from './ability_handlers_magic.ts';
import { psionicUseAbilityHandler, slaUseAbilityHandler } from './ability_handlers_psionics.ts';
import {
  itemAbilityUseHandler,
  reallocateEssentiaHandler,
  resourcePoolUseAbilityHandler,
  soulmeldTeleportHandler
} from './ability_handlers_tactical.ts';

/**
 * Deterministic ordered list of all `IntentType.UseAbility` handlers.
 * Specific prefixes and exact IDs precede broader prefixes; `resource_pool` runs last.
 */
export const DND35E_USE_ABILITY_HANDLERS: ReadonlyArray<DnD35eUseAbilityHandler<unknown>> = [
  chargeUseAbilityHandler as DnD35eUseAbilityHandler<unknown>,
  itemAbilityUseHandler as DnD35eUseAbilityHandler<unknown>,
  reallocateEssentiaHandler as DnD35eUseAbilityHandler<unknown>,
  soulmeldTeleportHandler as DnD35eUseAbilityHandler<unknown>,
  martialManeuverHandler as DnD35eUseAbilityHandler<unknown>,
  recoverDeckHandler as DnD35eUseAbilityHandler<unknown>,
  recoverManeuverHandler as DnD35eUseAbilityHandler<unknown>,
  specialAttackUseAbilityHandler as DnD35eUseAbilityHandler<unknown>,
  harrierHarryHandler as DnD35eUseAbilityHandler<unknown>,
  tacticalToggleHandler as DnD35eUseAbilityHandler<unknown>,
  channelSpellUseHandler as DnD35eUseAbilityHandler<unknown>,
  spellAbilityUseHandler as DnD35eUseAbilityHandler<unknown>,
  slaUseAbilityHandler as DnD35eUseAbilityHandler<unknown>,
  psionicUseAbilityHandler as DnD35eUseAbilityHandler<unknown>,
  bindVestigeHandler as DnD35eUseAbilityHandler<unknown>,
  suppressVestigeSignHandler as DnD35eUseAbilityHandler<unknown>,
  useVestigeAbilityHandler as DnD35eUseAbilityHandler<unknown>,
  disobeyVestigeHandler as DnD35eUseAbilityHandler<unknown>,
  shadowMysteryHandler as DnD35eUseAbilityHandler<unknown>,
  truenameUtteranceHandler as DnD35eUseAbilityHandler<unknown>,
  dismissEffectHandler as DnD35eUseAbilityHandler<unknown>,
  spellStateControlHandler as DnD35eUseAbilityHandler<unknown>,
  resourcePoolUseAbilityHandler as DnD35eUseAbilityHandler<unknown>
];

const HANDLERS_BY_TARGETING_VERB: ReadonlyMap<string, DnD35eUseAbilityHandler<unknown>> = new Map(
  DND35E_USE_ABILITY_HANDLERS.flatMap((h) => (h.targetingVerbs ?? []).map((v) => [v, h] as const))
);

/** Match result returned by `findDnD35eAbilityHandler`. */
export interface MatchedDnD35eAbilityHandler<TParsed = unknown> {
  readonly handler: DnD35eUseAbilityHandler<TParsed>;
  readonly parsed: TParsed;
}

/** Finds the registered `DnD35eUseAbilityHandler` matching `effectId` in deterministic order. */
export function findDnD35eAbilityHandler(effectId: string): MatchedDnD35eAbilityHandler | undefined {
  for (const handler of DND35E_USE_ABILITY_HANDLERS) {
    const parsed = handler.parse(effectId);
    if (parsed !== undefined) {
      return { handler, parsed };
    }
  }
  return undefined;
}

/** Finds the registered `DnD35eUseAbilityHandler` owning targeting-mode `verb`. */
export function findDnD35eAbilityHandlerByTargetingVerb(verb: string | undefined): DnD35eUseAbilityHandler | undefined {
  return verb ? HANDLERS_BY_TARGETING_VERB.get(verb) : undefined;
}
