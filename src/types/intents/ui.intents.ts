import type { IntentType } from './intent.enum.ts';
import type { BaseIntent } from './core.intents.ts';
import type { EntityId } from '../game-state.types.ts';

/** Intent to toggle the visibility of the inventory screen overlay. */
export interface ToggleInventoryIntent extends BaseIntent {
  readonly type: IntentType.ToggleInventory;
  readonly isImmediate: true;
}

/** Intent to toggle the faction reputation display overlay. */
export interface ToggleFactionsIntent extends BaseIntent {
  readonly type: IntentType.ToggleFactions;
  readonly isImmediate: true;
}

/** Intent to toggle the gameplay settings menu overlay. */
export interface ToggleSettingsIntent extends BaseIntent {
  readonly type: IntentType.ToggleSettings;
  readonly isImmediate: true;
}

/** Intent to initialize dialogue session with a target NPC. */
export interface StartDialogueIntent extends BaseIntent {
  readonly type: IntentType.StartDialogue;
  readonly targetId: EntityId;
  readonly dialogueId: string;
}

/** Intent to choose a dialogue option inside active conversation. */
export interface SelectDialogueOptionIntent extends BaseIntent {
  readonly type: IntentType.SelectDialogueOption;
  readonly optionId: string;
  readonly isImmediate: true;
}

/** Intent to terminate active dialogue session. */
export interface CloseDialogueIntent extends BaseIntent {
  readonly type: IntentType.CloseDialogue;
  readonly isImmediate: true;
}

/** Intent to close the active Trade or Services modal overlay. */
export interface CloseTradeIntent extends BaseIntent {
  readonly type: IntentType.CloseTrade;
  readonly isImmediate: true;
}

/** Intent to toggle the quest log dashboard overlay. */
export interface ToggleQuestsIntent extends BaseIntent {
  readonly type: IntentType.ToggleQuests;
  readonly isImmediate: true;
}

/** Intent to toggle the investigation board overlay. */
export interface ToggleInvestigationIntent extends BaseIntent {
  readonly type: IntentType.ToggleInvestigation;
  readonly isImmediate: true;
}

/** Intent to toggle the debug overlay developer panel. */
export interface ToggleDebugIntent extends BaseIntent {
  readonly type: IntentType.ToggleDebug;
  readonly isImmediate: true;
}

/** Intent to toggle the player chronicle/nemesis dossier overlay. */
export interface ToggleDossierIntent extends BaseIntent {
  readonly type: IntentType.ToggleDossier;
  readonly isImmediate: true;
}

/** Intent to ask an NPC about a specific knowledge topic. */
export interface AskAboutIntent extends BaseIntent {
  readonly type: IntentType.AskAbout;
  readonly entityId: EntityId;
  readonly topicId: string;
  readonly isImmediate: true;
}

/** Intent to prompt an NPC for gossip rumors in dynamic dialogue nodes. */
export interface GossipIntent extends BaseIntent {
  readonly type: IntentType.Gossip;
  readonly entityId: EntityId;
  readonly isImmediate: true;
}

/** Intent to toggle the historical ledger overlay. */
export interface ToggleLedgerIntent extends BaseIntent {
  readonly type: IntentType.ToggleLedger;
  readonly isImmediate: true;
}

/** Intent to toggle the multi-century World Legends & Macro Map browser overlay. */
export interface ToggleLegendsIntent extends BaseIntent {
  readonly type: IntentType.ToggleLegends;
  readonly isImmediate: true;
}

/** Intent to toggle the 3D Daggerfall-style dungeon automap modal overlay. */
export interface ToggleAutomapIntent extends BaseIntent {
  readonly type: IntentType.ToggleAutomap;
  readonly isImmediate: true;
}

/** Intent to add, update, or remove a persistent player note pinned on the 3D automap. */
export interface SetAutomapNoteIntent extends BaseIntent {
  readonly type: IntentType.SetAutomapNote;
  readonly areaId: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly label: string | null;
  readonly isImmediate: true;
}

/** Intent to toggle the Homestead Resident & Policy Board modal overlay. */
export interface ToggleHomesteadIntent extends BaseIntent {
  readonly type: IntentType.ToggleHomestead;
  readonly isImmediate: true;
}

/** Intent to toggle a cartridge-contributed modal overlay by modal ID. */
export interface ToggleCartridgeModalIntent extends BaseIntent {
  readonly type: IntentType.ToggleCartridgeModal;
  readonly modalId: string;
  readonly isImmediate: true;
}
