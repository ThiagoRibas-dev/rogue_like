import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { getActorInvariantTracks } from '../../../systems/invariant_track.system.ts';
import { ComponentType, type FighterComponent, type PositionComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { hydrateArchetypeData } from '../archetype_resolver.ts';
import { evaluateDnD35ActorStatDAG } from '../modifiers/dag_resolver.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { getDnD35EntityData, getDnD35Race, resolveDnD35eRulesetOptions, setDnD35EntityData } from '../srd_registry.ts';
import { applyCreatureTemplate } from '../templates.ts';
import type { DnD35CompanionEntry, DnD35EntityData } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent, type DnD35RaceDefinition } from '../types/dnd35e_system.types.ts';
import {
  computeAnimalCompanionAdvancement,
  computeFamiliarAdvancement,
  FALLBACK_FAMILIARS_REGISTRY,
  makeAbilityEntry
} from './companion_advancement.ts';
import { upsertLinkedServantActor } from './companion_spawning.ts';

function syncSingleCompanionEntry(
  state: GameState,
  masterEntityId: EntityId,
  masterPos: PositionComponent,
  masterData: DnD35EntityData,
  entry: DnD35CompanionEntry,
  raceDef: DnD35RaceDefinition,
  sysContent?: ReturnType<typeof getDnD35SystemContent>
): GameState {
  const hydrated = hydrateArchetypeData(
    raceDef,
    undefined,
    sysContent as unknown as Record<string, unknown> | undefined
  );
  const baseData: DnD35EntityData =
    masterData.alignment !== undefined ? { ...hydrated, alignment: masterData.alignment } : hydrated;
  const isCompanion = entry.tags.includes('animal_companion');
  const isFamiliar = entry.tags.includes('familiar');
  const compAdv = isCompanion
    ? computeAnimalCompanionAdvancement(masterData.scalingPools?.['animal_companion_effective_level'] ?? 1)
    : undefined;
  const masterChassis = aggregateProgressionChassis(masterData.tracks, 0);
  const effFamLevel =
    masterData.scalingPools?.['familiar_master_effective_level'] ?? Math.max(1, masterChassis.totalHD);
  const famAdv = isFamiliar ? computeFamiliarAdvancement(effFamLevel) : undefined;
  const masterFighter = getComponent(state, masterEntityId, ComponentType.Fighter) as FighterComponent | undefined;

  const bonusHd = compAdv?.bonusHd ?? 0;
  const totalNatArmor =
    baseData.naturalArmorBonus + (compAdv?.naturalArmorBonus ?? 0) + (famAdv?.naturalArmorBonus ?? 0);
  let scaledData: DnD35EntityData = {
    ...baseData,
    tracks: baseData.tracks.map((t) => ({ ...t, levels: t.levels + bonusHd })),
    naturalArmorBonus: totalNatArmor,
    abilityScores: {
      str: makeAbilityEntry((baseData.abilityScores.str?.base ?? 10) + (compAdv?.strDexBonus ?? 0)),
      dex: makeAbilityEntry((baseData.abilityScores.dex?.base ?? 10) + (compAdv?.strDexBonus ?? 0)),
      con: baseData.abilityScores.con ?? makeAbilityEntry(10),
      int: famAdv
        ? makeAbilityEntry(Math.max(baseData.abilityScores.int?.base ?? 2, famAdv.intScore))
        : baseData.abilityScores.int,
      wis: baseData.abilityScores.wis ?? makeAbilityEntry(12),
      cha: baseData.abilityScores.cha ?? makeAbilityEntry(6)
    },
    activeClassFeatures: Array.from(
      new Set([
        ...(baseData.activeClassFeatures ?? []),
        ...(compAdv?.specialAbilities ?? []),
        ...(famAdv?.specialAbilities ?? [])
      ])
    ),
    feats: Array.from(
      new Set([...baseData.feats, ...(compAdv?.specialAbilities.includes('multiattack') ? ['multiattack'] : [])])
    )
  };

  if (entry.templateIds && entry.templateIds.length > 0 && sysContent?.templates) {
    const hdOverride = entry.effectiveHdMode === 'master_total_hd' ? Math.max(1, masterChassis.totalHD) : undefined;
    const rulesetOptions = resolveDnD35eRulesetOptions(state.campaign);
    for (const tplId of entry.templateIds) {
      const tplDef = sysContent.templates[tplId];
      if (!tplDef) continue;
      scaledData = applyCreatureTemplate(scaledData, tplDef, {
        sysContent,
        rulesetOptions,
        ...(hdOverride !== undefined ? { effectiveTotalHdOverride: hdOverride } : {})
      });
    }
  }

  if (entry.inheritMasterBaseSaves === true && scaledData.tracks.length > 0) {
    const ownChassis = aggregateProgressionChassis(scaledData.tracks, 0);
    const firstTrack = scaledData.tracks[0]!;
    scaledData = {
      ...scaledData,
      tracks: [
        {
          ...firstTrack,
          explicitFort: Math.max(ownChassis.baseSaves.fort, masterChassis.baseSaves.fort),
          explicitRef: Math.max(ownChassis.baseSaves.ref, masterChassis.baseSaves.ref),
          explicitWill: Math.max(ownChassis.baseSaves.will, masterChassis.baseSaves.will)
        },
        ...scaledData.tracks.slice(1)
      ]
    };
  }

  const dagStats = evaluateDnD35ActorStatDAG({
    baseSize: scaledData.sizeCategory,
    rawAbilities: scaledData.abilityScores,
    tracks: scaledData.tracks,
    baseNaturalArmor: scaledData.naturalArmorBonus,
    statModifiers: scaledData.statModifiers ?? []
  });

  const masterMaxHp = masterFighter?.maxHp ?? 6;
  const masterBab = masterFighter?.attack ?? 0;
  const computedHp =
    entry.hpFormula === 'equal_master_max_hp'
      ? Math.max(1, masterMaxHp)
      : entry.hpFormula === 'half_master_max_hp'
        ? Math.max(1, Math.floor(masterMaxHp / 2))
        : isFamiliar
          ? Math.max(dagStats.maxHp, Math.max(1, Math.floor(masterMaxHp / 2)))
          : dagStats.maxHp;

  const upsertRes = upsertLinkedServantActor(state, masterEntityId, masterPos, entry.tags, entry.grantedTags ?? [], {
    name: entry.name ?? `${raceDef.name}${isFamiliar ? ' Familiar' : ''}`,
    renderChar: raceDef.name.charAt(0).toLowerCase(),
    renderColor: isFamiliar ? '#deb887' : '#c0a080',
    hp: computedHp,
    attack: isFamiliar
      ? Math.max(dagStats.attackBonus, masterBab + dagStats.effectiveAbilityModifiers.dex)
      : dagStats.attackBonus,
    ac: dagStats.acBreakdown.fullAC,
    hd: Math.max(
      1,
      scaledData.tracks.reduce((sum, t) => sum + t.levels, 0)
    ),
    bodyPlan: raceDef.anatomyBodyPlan ?? (isCompanion ? 'quadruped' : 'humanoid_biped'),
    dndData: scaledData
  });

  let latestMaster = getDnD35EntityData(upsertRes.state, masterEntityId);
  const stateAfterMasterUpdate = upsertRes.state;
  const famCatalog = sysContent?.familiars ?? FALLBACK_FAMILIARS_REGISTRY;
  const famEntry = famCatalog.familiars.find(
    (f) => f.id === entry.id || f.id === entry.raceId || f.creatureRaceId === entry.raceId
  );
  if ((isFamiliar || entry.tags.includes('psicrystal')) && famEntry) {
    const cleanedMasterMods = (latestMaster.statModifiers ?? []).filter(
      (m) => !m.sourceId.startsWith(`familiar:${famEntry.id}:`)
    );
    const nextMasterMods = [
      ...cleanedMasterMods,
      ...famEntry.masterEffects.modifiers.map((m) => ({
        targetStat: m.target,
        value: m.value,
        bonusType: m.type,
        sourceId: `familiar:${famEntry.id}:${m.id}`,
        sourcePath: `familiar:${famEntry.id}/${m.id}`,
        origin: 'ex' as const
      }))
    ];
    latestMaster = {
      ...latestMaster,
      statModifiers: nextMasterMods
    };
  }
  if (latestMaster.companions?.some((c) => c.id === entry.id)) {
    const updatedList = latestMaster.companions.map((c): DnD35CompanionEntry => {
      if (c.id !== entry.id) return c;
      const { awaitingRespawnSinceDay: _d, awaitingRespawnSinceHour: _h, awaitingRespawnUntilTurn: _t, ...rest } = c;
      return { ...rest, entityId: upsertRes.entityId };
    });
    return setDnD35EntityData(stateAfterMasterUpdate, masterEntityId, { ...latestMaster, companions: updatedList });
  }
  return setDnD35EntityData(stateAfterMasterUpdate, masterEntityId, latestMaster);
}

/**
 * Synchronizes and spawns companion or familiar entities linked to a master actor.
 * Preserves Universal Actor Symmetry (`RulesetDataComponent` + `FighterComponent` + `ControllerLinkComponent`).
 */
export function syncActorCompanionsAndFamiliars(state: GameState, masterEntityId: EntityId): GameState {
  const dndData = getDnD35EntityData(state, masterEntityId);
  const masterPos = getComponent(state, masterEntityId, ComponentType.Position) as PositionComponent | undefined;
  if (!masterPos) return state;

  const entries: DnD35CompanionEntry[] = [...(dndData.companions ?? [])];
  if (dndData.animalCompanionId && !entries.some((e) => e.tags.includes('animal_companion'))) {
    entries.push({
      id: `comp_${dndData.animalCompanionId}`,
      raceId: dndData.animalCompanionId,
      tags: ['animal_companion']
    });
  }
  if (dndData.familiarId && !entries.some((e) => e.tags.includes('familiar'))) {
    entries.push({ id: `fam_${dndData.familiarId}`, raceId: dndData.familiarId, tags: ['familiar'] });
  }

  const forfeitedTagSet = new Set<string>();
  for (const track of getActorInvariantTracks(state, masterEntityId)) {
    if (track.status === 'violated' && track.violationScope !== 'temporary') {
      for (const tag of track.forfeitCompanionTags ?? []) {
        forfeitedTagSet.add(tag);
      }
    }
  }

  let nextState = state;
  const sysContent = getDnD35SystemContent(nextState.campaign);
  for (const entry of entries) {
    if (entry.awaitingRespawnSinceDay !== undefined || entry.awaitingRespawnUntilTurn !== undefined) continue;
    if (entry.tags.some((t) => forfeitedTagSet.has(t))) continue;
    const raceDef = getDnD35Race(sysContent as unknown as Record<string, unknown> | undefined, entry.raceId);
    if (raceDef) {
      nextState = syncSingleCompanionEntry(
        nextState,
        masterEntityId,
        masterPos,
        getDnD35EntityData(nextState, masterEntityId),
        entry,
        raceDef,
        sysContent
      );
    }
  }
  return nextState;
}
