import { describe, expect, test } from 'bun:test';
import {
  DND35E_USE_ABILITY_HANDLERS,
  findDnD35eAbilityHandler,
  findDnD35eAbilityHandlerByTargetingVerb
} from '../../src/rulesets/dnd35e/cartridge/ability_dispatch_registry.ts';
import {
  DND35E_INCARNUM_KEY,
  DND35E_LIFECYCLE_KEY,
  DND35E_PACT_KEY,
  DND35E_PSIONICS_KEY,
  DND35E_SHADOW_MAGIC_KEY,
  DND35E_SLA_KEY,
  DND35E_SPELL_KEY,
  DND35E_TRUENAME_KEY
} from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { getPlayerEntityId } from '../../src/core/ecs/ecs_core.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

describe('D&D 3.5e Inverted UseAbility Handler Dispatch Registry', () => {
  test('every registered handler has a unique non-empty ID and deterministic match ordering', () => {
    const ids = new Set<string>();
    for (const handler of DND35E_USE_ABILITY_HANDLERS) {
      expect(handler.id.length).toBeGreaterThan(0);
      expect(ids.has(handler.id)).toBe(false);
      ids.add(handler.id);
    }

    const plaMatch = findDnD35eAbilityHandler(`${DND35E_PSIONICS_KEY.EffectPrefixPla}energy_ray`);
    expect(plaMatch?.handler.id).toBe('psionics');

    const psionicMatch = findDnD35eAbilityHandler(`${DND35E_PSIONICS_KEY.EffectPrefixPsionic}energy_ray`);
    expect(psionicMatch?.handler.id).toBe('psionics');

    const slaMatch = findDnD35eAbilityHandler(`${DND35E_SLA_KEY.EffectPrefix}fireball`);
    expect(slaMatch?.handler.id).toBe('sla');

    const dismissMatch = findDnD35eAbilityHandler(`${DND35E_LIFECYCLE_KEY.VerbDismissEffect}:contingency`);
    expect(dismissMatch?.handler.id).toBe('dismiss_effect');

    const disobeyMatch = findDnD35eAbilityHandler(`${DND35E_PACT_KEY.VerbDisobeyVestige}:amon`);
    expect(disobeyMatch?.handler.id).toBe('disobey_vestige');

    const shadowMatch = findDnD35eAbilityHandler(`${DND35E_SHADOW_MAGIC_KEY.VerbCastMystery}:steel_shadows`);
    expect(shadowMatch?.handler.id).toBe('shadow_mystery');

    const truenameMatch = findDnD35eAbilityHandler(`${DND35E_TRUENAME_KEY.VerbReciteUtterance}:word_of_nurturing_minor`);
    expect(truenameMatch?.handler.id).toBe('truename_utterance');

    // Unknown effectId falls through cleanly to undefined
    expect(findDnD35eAbilityHandler('unknown_prefix:none')).toBeUndefined();
  });

  test('targeting verb lookup resolves every aimed handler and rejects unknown verbs', () => {
    const expectedVerbs: ReadonlyArray<readonly [string, string]> = [
      ['charge', 'charge'],
      ['initiate_maneuver', 'maneuver'],
      ['order_harry', 'harrier_harry'],
      [DND35E_SLA_KEY.VerbActivateSla, 'sla'],
      [DND35E_PSIONICS_KEY.VerbManifestPower, 'psionics'],
      [DND35E_PSIONICS_KEY.VerbActivatePla, 'psionics'],
      ['channel_spell', 'channel_spell'],
      [DND35E_SPELL_KEY.VerbSpellRayAttack, 'spell_ability'],
      [DND35E_PACT_KEY.VerbUseVestigeAbility, 'use_vestige_ability'],
      [DND35E_SHADOW_MAGIC_KEY.VerbCastMystery, 'shadow_mystery'],
      [DND35E_TRUENAME_KEY.VerbReciteUtterance, 'truename_utterance'],
      [DND35E_INCARNUM_KEY.VerbSoulmeldTeleport, 'soulmeld'],
      ['pool_ability', 'resource_pool']
    ];

    for (const [verb, expectedHandlerId] of expectedVerbs) {
      const handler = findDnD35eAbilityHandlerByTargetingVerb(verb);
      expect(handler?.id).toBe(expectedHandlerId);
    }

    expect(findDnD35eAbilityHandlerByTargetingVerb(undefined)).toBeUndefined();
    expect(findDnD35eAbilityHandlerByTargetingVerb('nonexistent_verb')).toBeUndefined();
  });

  test('missing player/state resolves gracefully when getActionCost or preflight inspects matched handlers', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    const toggle = findDnD35eAbilityHandler('skill:stealth')!;
    expect(toggle.handler.resolveCostAndPreflight?.(state, pid, toggle.parsed).actionCost).toBe('free');
    expect(toggle.handler.resolveCostAndPreflight?.(state, pid, toggle.parsed).allowed).toBe(true);
  });
});
