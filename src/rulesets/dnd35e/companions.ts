export {
  FAVORED_ENEMY_BONUS_STEP,
  computeAnimalCompanionAdvancement,
  computeFamiliarAdvancement,
  resolveExaltedCompanionEffectiveLevel
} from './companions/companion_advancement.ts';

export { activateFeatLevelSummonUnit, spawnSummonedRaceActor } from './companions/companion_spawning.ts';

export { syncActorCompanionsAndFamiliars } from './companions/companion_sync.ts';

export {
  processPendingDawnCompanionRespawns,
  processPendingRoundCompanionRespawns,
  syncDeadCompanionRespawnMarkers
} from './companions/companion_respawn.ts';

export {
  bindCohortEntityToMaster,
  bindFollowerEntityToMaster,
  bindTamedOrPurchasedBeastToMaster,
  evaluateCohortEligibilityForMaster
} from './companions/companion_leadership_binding.ts';

export {
  acquireOrReplaceMonstrousOrMountCompanion,
  manifestPowerFromCompanionPpReserve,
  mirrorSpellOrEffectAcrossCompanionBond,
  recruitCohortForMaster
} from './companions/companion_bonds_and_recruitment.ts';
