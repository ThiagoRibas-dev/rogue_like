import { describe, expect, test } from 'bun:test';
import { DEED_TAG } from '../../../src/constants/social.constants.ts';
import { addComponent, getComponent } from '../../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../../src/core/rng.ts';
import {
  applyLevelUpToActor,
  validateCharacterCreationStep
} from '../../../src/rulesets/dnd35e/character_builder.ts';
import {
  atoneActorInvariantTrack,
  evaluateActorAlignmentInvariants,
  evaluateActorGearInvariants
} from '../../../src/rulesets/dnd35e/combat/invariant_enforcement.ts';
import { isClassProgressionBlocked } from '../../../src/rulesets/dnd35e/combat/invariant_scaling.ts';
import { executeDnD35eSpellCast } from '../../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { hydratePreparedSpellSlot } from '../../../src/rulesets/dnd35e/magic/spellbook_actions.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { spawnItem } from '../../../src/core/ecs/ecs_item_promoter.ts';
import { getActorInvariantTracks } from '../../../src/systems/invariant_track.system.ts';
import { processEquipItemIntent } from '../../../src/systems/inventory/equipment_slots.ts';
import { evaluateWitnessedDeed } from '../../../src/systems/reputation.system.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type InventoryComponent,
  type ReligionComponent
} from '../../../src/types/components.types.ts';
import { buildClericDraft, createLiveDnD35eActor } from '../../_helpers/dnd35e_live.ts';
import { buildGameState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';

describe('Wave 221B — Batch 7B (Gaps 10–17): Cleric Neutral-Deity Rule, Opposed Spells, Progression Locks, Paladin Subordinates & Druid Dual-Scope Oaths', () => {
  test('Gaps 10 & 11: True Neutral Cleric cannot worship non-neutral deity & Druid/Cleric forbid opposed-alignment spells', () => {
    initRNG(22175);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;

    // Gap 10: True Neutral ('N') Cleric worshipping Pelor ('NG') is rejected per PHB p. 32
    const tnPelorDraft = buildClericDraft('Apathy', 'pelor', 'N');
    const validation = validateCharacterCreationStep(tnPelorDraft, 'class', sys);
    expect(validation.valid).toBe(false);
    expect((validation.reason ?? '').toLowerCase()).toMatch(/neutral|step/);

    // Valid NG Cleric of Pelor passes
    const validClericDraft = buildClericDraft('Lumina', 'pelor', 'NG');
    expect(validateCharacterCreationStep(validClericDraft, 'class', sys).valid).toBe(true);

    // Gap 11: Druid class declares forbidOpposedAlignmentSpells = true and blocks opposed-descriptor spell casts
    expect(sys.classes['druid']?.forbidOpposedAlignmentSpells).toBe(true);
    const baseState = buildGameState(campaign);
    const druidCreated = createLiveDnD35eActor(
      baseState,
      {
        characterName: 'Briar',
        raceId: 'human',
        classId: 'druid',
        alignment: 'NG',
        abilityMethod: 'point_buy',
        pointBuyBudget: 25,
        baseAbilityScores: { str: 10, dex: 12, con: 14, int: 12, wis: 16, cha: 10 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { concentration: 4, survival: 4 },
        selectedFeats: ['spell_focus_conjuration', 'toughness'],
        knownSpells: [],
        equipmentMode: 'custom',
        customEquipmentItems: [],
        animalCompanionId: 'wolf'
      },
      { isPlayer: true, x: 5, y: 5 }
    );
    let state = hydratePreparedSpellSlot(druidCreated.state, druidCreated.entityId, 'druid', 'protection_from_good', 1);
    const evilCast = executeDnD35eSpellCast(state, druidCreated.entityId, { x: 5, y: 5 }, {
      classId: 'druid',
      spellId: 'protection_from_good'
    });
    expect(evilCast.success).toBe(false);
    expect(evilCast.state.messages.some((m) => m.text.includes('opposed'))).toBe(true);
  });

  test('Gaps 12, 13 & 14: Paladin LG-only subordinate rule allows CG adventuring ally, breaches on CG cohort/retainer, forfeits mount & blocks Paladin advancement', () => {
    initRNG(22176);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const baseState = buildGameState(campaign);

    const paladinCreated = createLiveDnD35eActor(
      baseState,
      {
        characterName: 'Valiant',
        raceId: 'human',
        classId: 'paladin',
        alignment: 'LG',
        abilityMethod: 'point_buy',
        pointBuyBudget: 32,
        baseAbilityScores: { str: 16, dex: 10, con: 14, int: 10, wis: 14, cha: 16 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { diplomacy: 4, ride: 4 },
        selectedFeats: ['power_attack', 'toughness'],
        knownSpells: [],
        equipmentMode: 'custom',
        customEquipmentItems: []
      },
      { isPlayer: true, x: 5, y: 5 }
    );
    let state = paladinCreated.state;
    const paladinId = paladinCreated.entityId;

    // Add a Chaotic Good regular adventuring companion (role: 'companion', NOT a retainer/cohort) -> ALLOWED!
    const cgAlly = createLiveDnD35eActor(state, buildClericDraft('Robin', 'kord', 'CG'), {
      isPlayer: false,
      factionId: 'player',
      x: 6,
      y: 5
    });
    state = addComponent(cgAlly.state, cgAlly.entityId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: paladinId,
      role: 'companion',
      stance: 'aggressive',
      tags: ['ally']
    });
    state = evaluateActorAlignmentInvariants(state, paladinId);
    expect(isClassProgressionBlocked(getDnD35EntityData(state, paladinId), 'paladin')).toBe(false);

    // Spawn a Special Mount linked to the Paladin
    const mountCreated = createLiveDnD35eActor(state, buildClericDraft('Charger', 'pelor', 'LG'), {
      isPlayer: false,
      factionId: 'player',
      x: 5,
      y: 6
    });
    state = addComponent(mountCreated.state, mountCreated.entityId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: paladinId,
      role: 'companion',
      stance: 'defensive',
      tags: ['special_mount']
    });
    const mountId = mountCreated.entityId;

    // Now designate the CG ally as a Paladin retainer/cohort -> VIOLATES requiredSubordinateAlignments: ['LG']!
    state = addComponent(state, cgAlly.entityId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: paladinId,
      role: 'retainer',
      stance: 'defensive',
      tags: ['cohort']
    });
    state = evaluateActorAlignmentInvariants(state, paladinId);

    // Paladin progression is locked AND special mount is forfeited!
    expect(isClassProgressionBlocked(getDnD35EntityData(state, paladinId), 'paladin')).toBe(true);
    expect(state.entities).not.toContain(mountId);

    const blockedLevelUp = applyLevelUpToActor(state, paladinId, {
      classId: 'paladin',
      hpMethod: 'average',
      selectedFeats: [],
      addedSkillRanks: {}
    });
    expect(blockedLevelUp.success).toBe(false);
    expect(blockedLevelUp.errorReason).toContain('blocked');
  });

  test('Gaps 15, 16 & 17: Druid temporary metal-armor breach keeps Ex features, companion & progression; full violation strips all & forfeits companion', () => {
    initRNG(22177);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const baseState = buildGameState(campaign);

    const druidCreated = createLiveDnD35eActor(
      baseState,
      {
        characterName: 'Oakheart',
        raceId: 'human',
        classId: 'druid',
        alignment: 'NG',
        abilityMethod: 'point_buy',
        pointBuyBudget: 25,
        baseAbilityScores: { str: 12, dex: 12, con: 14, int: 10, wis: 16, cha: 10 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { handle_animal: 4, survival: 4 },
        selectedFeats: ['spell_focus_conjuration', 'toughness'],
        knownSpells: [],
        equipmentMode: 'custom',
        customEquipmentItems: [],
        animalCompanionId: 'wolf'
      },
      { isPlayer: true, x: 5, y: 5 }
    );
    let state = druidCreated.state;
    const druidId = druidCreated.entityId;

    const wolfId = state.entities.find(
      (id) => (getComponent(state, id, ComponentType.ControllerLink) as ControllerLinkComponent | undefined)?.controllerEntityId === druidId
    )!;
    expect(wolfId).toBeDefined();

    // 1. Temporary Violation: Equip metal armor (chain_shirt)
    const [s1, armorId] = spawnItem(state, 'chain_shirt');
    const inv = getComponent(s1, druidId, ComponentType.Inventory) as InventoryComponent;
    const armorIdx = inv.items.length;
    state = addComponent(s1, druidId, { ...inv, items: [...inv.items, armorId] });
    state = processEquipItemIntent(state, druidId, armorIdx).state;
    state = evaluateActorGearInvariants(state, druidId, { onGearChanged: true });

    const tempDnd = getDnD35EntityData(state, druidId);
    // Casting is suppressed, but Ex features (`nature_sense`), Animal Companion, and Druid progression remain INTACT!
    expect(tempDnd.suppressedBundleIds).toContain('casting:druid');
    expect(tempDnd.suppressedBundleIds).not.toContain('nature_sense');
    expect(isClassProgressionBlocked(tempDnd, 'druid')).toBe(false);
    expect(state.entities).toContain(wolfId);

    // 2. Full Violation: Desecrate nature (or alignment shift to LG)
    state = setDnD35EntityData(state, druidId, { ...getDnD35EntityData(state, druidId), alignment: 'LG' });
    state = evaluateWitnessedDeed(state, {
      actorId: druidId,
      deedTags: [DEED_TAG.DesecrateNature],
      severity: 50,
      polarity: 'negative'
    }).state;

    const fullDnd = getDnD35EntityData(state, druidId);
    expect(fullDnd.suppressedBundleIds).toContain('casting:druid');
    expect(fullDnd.suppressedBundleIds).toContain('nature_sense');
    expect(isClassProgressionBlocked(fullDnd, 'druid')).toBe(true);
    expect(state.entities).not.toContain(wolfId);
  });

  test('Live regressions: patron_deity_unchanged revocation & atonement + no_abandoning_allies deed violation', () => {
    initRNG(22178);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const baseSys = getDnD35SystemContent(campaign)!;
    // Clone campaign with a custom oath feat watching 'no_abandoning_allies'
    const customCampaign = {
      ...campaign,
      systemContent: {
        ...(campaign.systemContent ?? {}),
        feats: {
          ...baseSys.feats,
          test_vow_of_fellowship: {
            id: 'test_vow_of_fellowship',
            name: 'Vow of Fellowship',
            sourceOrigin: 'non_srd' as const,
            featCategory: 'exalted' as const,
            description: 'Never abandon an ally in peril.',
            isFighterBonusFeat: false,
            invariantProfile: {
              trackId: 'vow_of_fellowship_oath',
              atoneable: true,
              requiresAtonement: true,
              watchedRules: ['no_abandoning_allies' as const]
            },
            effectBundle: {
              bundleId: 'feat_vow_of_fellowship',
              name: 'Vow of Fellowship',
              category: 'feat' as const,
              usageMode: 'passive' as const,
              grantedTags: ['feat:vow_of_fellowship']
            }
          }
        }
      }
    };
    const baseState = buildGameState(customCampaign);

    // 1. Servant of the Heavens binds patron deity ('pelor') on acquisition; switching deity violates oath!
    const created = createLiveDnD35eActor(
      baseState,
      {
        ...buildClericDraft('Votary', 'pelor', 'LG'),
        selectedFeats: ['servant_of_the_heavens', 'toughness']
      },
      { isPlayer: true, x: 5, y: 5 }
    );
    let state = created.state;
    const actorId = created.entityId;
    state = evaluateActorAlignmentInvariants(state, actorId);
    const initialTrack = getActorInvariantTracks(state, actorId).find(
      (t) => t.trackId === 'servant_of_the_heavens_oath'
    );
    expect(initialTrack?.status).toBe('active');
    expect(initialTrack?.boundPatronId).toBe('pelor');

    // Abandon patron deity ('pelor' -> 'heironeous') -> triggers violation & suppresses feat_servant_of_the_heavens
    const relBefore = getComponent(state, actorId, ComponentType.Religion) as ReligionComponent | undefined;
    if (relBefore) {
      state = addComponent(state, actorId, { ...relBefore, deityOrPatronId: 'heironeous' });
    }
    state = setDnD35EntityData(state, actorId, {
      ...getDnD35EntityData(state, actorId),
      deityId: 'heironeous'
    });
    state = evaluateActorAlignmentInvariants(state, actorId);
    const breachedTrack = getActorInvariantTracks(state, actorId).find(
      (t) => t.trackId === 'servant_of_the_heavens_oath'
    );
    expect(breachedTrack?.status).toBe('violated');
    expect(getDnD35EntityData(state, actorId).suppressedBundleIds).toContain('feat_servant_of_the_heavens');

    // Atonement fails while still worshipping the wrong patron deity
    const failedAtone = atoneActorInvariantTrack(state, actorId, 'servant_of_the_heavens_oath');
    expect(failedAtone.atoned).toBe(false);

    // Return to Pelor and atone -> track restored to 'active' & feat unsuppressed
    const relApostate = getComponent(state, actorId, ComponentType.Religion) as ReligionComponent | undefined;
    if (relApostate) {
      state = addComponent(state, actorId, { ...relApostate, deityOrPatronId: 'pelor' });
    }
    state = setDnD35EntityData(state, actorId, {
      ...getDnD35EntityData(state, actorId),
      deityId: 'pelor'
    });
    const okAtone = atoneActorInvariantTrack(state, actorId, 'servant_of_the_heavens_oath');
    expect(okAtone.atoned).toBe(true);
    state = okAtone.state;
    expect(
      getActorInvariantTracks(state, actorId).find((t) => t.trackId === 'servant_of_the_heavens_oath')?.status
    ).toBe('active');
    expect(getDnD35EntityData(state, actorId).suppressedBundleIds ?? []).not.toContain('feat_servant_of_the_heavens');

    // 2. no_abandoning_allies: witnessing DEED_TAG.AbandonAlly breaches the oath immediately
    state = setDnD35EntityData(state, actorId, {
      ...getDnD35EntityData(state, actorId),
      feats: [...getDnD35EntityData(state, actorId).feats, 'test_vow_of_fellowship']
    });
    state = evaluateActorAlignmentInvariants(state, actorId);
    expect(
      getActorInvariantTracks(state, actorId).find((t) => t.trackId === 'vow_of_fellowship_oath')?.status
    ).toBe('active');

    state = evaluateWitnessedDeed(state, {
      actorId,
      deedTags: [DEED_TAG.AbandonAlly],
      severity: 25,
      polarity: 'negative'
    }).state;
    expect(
      getActorInvariantTracks(state, actorId).find((t) => t.trackId === 'vow_of_fellowship_oath')?.status
    ).toBe('violated');
  });
});
