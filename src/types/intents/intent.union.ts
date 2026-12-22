import type { GameState } from '../game-state.types.ts';
import type { GameEvent } from '../events.types.ts';

import type { WaitIntent, ToggleEngineModeIntent, TogglePauseIntent, SetRTwPSpeedIntent } from './core.intents.ts';

import type { MoveIntent, ChangeAreaIntent } from './movement.intents.ts';

import type { ApplyIntent, InteractIntent, SayIntent } from './interaction.intents.ts';

import type {
  MeleeAttackIntent,
  ToggleTargetingIntent,
  MoveTargetIntent,
  FireAimedIntent,
  UseAbilityIntent
} from './combat.intents.ts';

import type { PickUpIntent, DropIntent, EquipItemIntent, UnequipItemIntent } from './inventory.intents.ts';

import type {
  ToggleInventoryIntent,
  ToggleFactionsIntent,
  ToggleSettingsIntent,
  StartDialogueIntent,
  SelectDialogueOptionIntent,
  CloseDialogueIntent,
  CloseTradeIntent,
  ToggleQuestsIntent,
  ToggleInvestigationIntent,
  ToggleDebugIntent,
  ToggleDossierIntent,
  AskAboutIntent,
  GossipIntent,
  ToggleLedgerIntent,
  ToggleLegendsIntent,
  ToggleAutomapIntent,
  SetAutomapNoteIntent,
  ToggleHomesteadIntent,
  ToggleCartridgeModalIntent
} from './ui.intents.ts';

import type { ToggleRotatedIntent, Toggle3DIntent, SetZoomLevelIntent, AdjustCameraZIntent } from './camera.intents.ts';

import type {
  DebugAdjustFactionStandingIntent,
  DebugAdjustPietyIntent,
  DebugAdvanceClockIntent,
  DebugClearBountiesIntent,
  DebugDespawnEntityIntent,
  DebugFastForwardSchemesIntent,
  DebugGodModeIntent,
  DebugGrantCurrencyIntent,
  DebugGrantXpIntent,
  DebugHealAndRestoreIntent,
  DebugMacroWorldActionIntent,
  DebugManageStatusIntent,
  DebugPromoteIntent,
  DebugResetNeedsMoodIntent,
  DebugRevealMapIntent,
  DebugSpawnEntityIntent,
  DebugSpawnItemIntent,
  DebugTeleportIntent
} from './debug.intents.ts';

import type { ToggleInspectIntent, MoveInspectIntent } from './inspect.intents.ts';

/** Discriminated union of all gameplay and interface command intents in the engine. */
export type Intent =
  | MoveIntent
  | WaitIntent
  | ChangeAreaIntent
  | DebugRevealMapIntent
  | DebugGodModeIntent
  | DebugSpawnEntityIntent
  | DebugSpawnItemIntent
  | DebugTeleportIntent
  | DebugAdvanceClockIntent
  | DebugMacroWorldActionIntent
  | DebugFastForwardSchemesIntent
  | DebugPromoteIntent
  | DebugHealAndRestoreIntent
  | DebugGrantXpIntent
  | DebugGrantCurrencyIntent
  | DebugManageStatusIntent
  | DebugResetNeedsMoodIntent
  | DebugAdjustFactionStandingIntent
  | DebugAdjustPietyIntent
  | DebugClearBountiesIntent
  | DebugDespawnEntityIntent
  | ToggleTargetingIntent
  | MoveTargetIntent
  | FireAimedIntent
  | MeleeAttackIntent
  | PickUpIntent
  | DropIntent
  | EquipItemIntent
  | UnequipItemIntent
  | ToggleInventoryIntent
  | ToggleFactionsIntent
  | ToggleSettingsIntent
  | UseAbilityIntent
  | ToggleEngineModeIntent
  | TogglePauseIntent
  | SetRTwPSpeedIntent
  | ToggleInspectIntent
  | MoveInspectIntent
  | ToggleRotatedIntent
  | Toggle3DIntent
  | SetZoomLevelIntent
  | AdjustCameraZIntent
  | StartDialogueIntent
  | SelectDialogueOptionIntent
  | CloseDialogueIntent
  | CloseTradeIntent
  | ToggleQuestsIntent
  | ToggleInvestigationIntent
  | ToggleDebugIntent
  | ToggleDossierIntent
  | AskAboutIntent
  | GossipIntent
  | ApplyIntent
  | InteractIntent
  | SayIntent
  | ToggleLedgerIntent
  | ToggleLegendsIntent
  | ToggleAutomapIntent
  | SetAutomapNoteIntent
  | ToggleHomesteadIntent
  | ToggleCartridgeModalIntent;

/** Structure representing the result of executing an action handler. */
export interface ActionResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly events?: ReadonlyArray<GameEvent>;
  readonly energyCost: number;
}
