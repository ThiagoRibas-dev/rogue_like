import type { JSX } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import type { EditorController } from '../../../../editor/campaign_editor.ts';
import { buildDefaultCampaignRecord } from '../../../../editor/default_record_builder.ts';
import type { ValidationError } from '../../../../editor/validator/validator.types.ts';
import { EntityTemplateSchema } from '../../../../types/campaign/entity.ts';
import { Button } from '../../primitives/Button.tsx';
import { dialogService } from '../../primitives/dialog_service.ts';
import { editorStore, escapeJsonPointerSegment, useEditorSelector } from '../editor_store.ts';
import { Schedule24hStripWidget } from '../widgets/Schedule24hStripWidget.tsx';
import {
  buildSafeCategoryEntryAddOps,
  WorkbenchAdditionalFieldsCard,
  WorkbenchFieldGroup,
  WorkbenchShell,
  type WorkbenchFieldSpec,
  type WorkbenchListItem
} from './WorkbenchShell.tsx';

type EntityFieldKey = Extract<keyof typeof EntityTemplateSchema.shape, string>;

const IDENTITY_FIELDS: ReadonlyArray<WorkbenchFieldSpec<EntityFieldKey>> = [
  { key: 'name', label: 'Display Name' },
  { key: 'glyph', label: 'Glyph' },
  { key: 'fg', label: 'Foreground Color' },
  { key: 'bg', label: 'Background Color' },
  { key: 'isActor', label: 'Is Actor' },
  { key: 'speed', label: 'Speed' },
  { key: 'faction', label: 'Faction' },
  { key: 'attitude', label: 'Default Attitude' },
  { key: 'languages', label: 'Languages' },
  { key: 'primaryLanguage', label: 'Primary Language' },
  { key: 'tags', label: 'Semantic Tags' }
];

const ROUTINE_FIELDS: ReadonlyArray<WorkbenchFieldSpec<EntityFieldKey>> = [
  { key: 'occupationId', label: 'Occupation' },
  { key: 'primaryJobTypeId', label: 'Primary Job Type' },
  { key: 'scheduleId', label: 'Schedule Template' },
  { key: 'scheduleOverrides', label: 'Schedule Overrides' },
  { key: 'laborPriorities', label: 'Labor Priorities' }
];

const COMBAT_GEAR_FIELDS: ReadonlyArray<WorkbenchFieldSpec<EntityFieldKey>> = [
  { key: 'archetypeId', label: 'Archetype' },
  { key: 'fighter', label: 'Combat Stats' },
  { key: 'rulesetData', label: 'Ruleset Data' },
  { key: 'bodyPlanId', label: 'Anatomy Body Plan' },
  { key: 'equipmentSlots', label: 'Equipment Slots' },
  { key: 'defaultEquipment', label: 'Default Equipment' },
  { key: 'inventoryConfig', label: 'Inventory Config' },
  { key: 'lootDrops', label: 'Loot Drops' },
  { key: 'currencyDrop', label: 'Currency Drop' }
];

const COMMERCE_FIELDS: ReadonlyArray<WorkbenchFieldSpec<EntityFieldKey>> = [
  { key: 'shop', label: 'Shop Configuration' },
  { key: 'services', label: 'Offered Services' }
];

const AI_DIALOGUE_FIELDS: ReadonlyArray<WorkbenchFieldSpec<EntityFieldKey>> = [
  { key: 'ai', label: 'AI Profile' },
  { key: 'dialogueId', label: 'Dialogue Tree' }
];

const SOCIAL_FIELDS: ReadonlyArray<WorkbenchFieldSpec<EntityFieldKey>> = [
  { key: 'traits', label: 'Traits' },
  { key: 'preferencePoolId', label: 'Preference Pool' },
  { key: 'ambitionIds', label: 'Ambitions' },
  { key: 'preferences', label: 'Inline Preferences' },
  { key: 'deedReactionRules', label: 'Deed Reaction Rules' },
  { key: 'needs', label: 'Baseline Needs' }
];

const HUSBANDRY_LIFECYCLE_FIELDS: ReadonlyArray<WorkbenchFieldSpec<EntityFieldKey>> = [
  { key: 'husbandryProfile', label: 'Husbandry Profile' },
  { key: 'lifeCycle', label: 'Life Cycle' },
  { key: 'tamingProfile', label: 'Taming Profile' }
];

const NPC_CURATED_KEYS = new Set<string>(
  [
    ...IDENTITY_FIELDS,
    ...ROUTINE_FIELDS,
    ...COMBAT_GEAR_FIELDS,
    ...COMMERCE_FIELDS,
    ...AI_DIALOGUE_FIELDS,
    ...SOCIAL_FIELDS,
    ...HUSBANDRY_LIFECYCLE_FIELDS
  ].map((f) => f.key)
);

const HIDDEN_ID_KEYS = new Set<string>(['id']);

/** Props for `<NpcWorkbench />`. */
export interface NpcWorkbenchProps {
  readonly controller: EditorController;
  readonly errors?: ReadonlyArray<ValidationError> | undefined;
}

/**
 * Compound NPC & Actor Workbench uniting Entity identity, appearance, occupation/schedule 24h strip,
 * Utility AI, Dialogue link, and Preferences/Ambitions into a single authoring view.
 */
export function NpcWorkbench({ controller, errors }: NpcWorkbenchProps): JSX.Element {
  const doc = controller.getDocument();
  const entities = doc.entities ?? {};
  const storeActiveItemId = useEditorSelector((s) => s.activeItemId);

  const items = useMemo<ReadonlyArray<WorkbenchListItem>>(() => {
    return Object.entries(entities)
      .map(([id, ent]) => ({
        id,
        label: ent.name || id,
        subtitle: [ent.isActor ? 'actor' : 'prop', ent.occupationId, ent.faction].filter(Boolean).join(' · ')
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [entities]);

  const [selectedId, setSelectedId] = useState<string | null>(() => {
    if (storeActiveItemId && storeActiveItemId in entities) return storeActiveItemId;
    const firstActor = Object.entries(entities).find(([, e]) => e.isActor)?.[0];
    return firstActor ?? items[0]?.id ?? null;
  });

  const activeId =
    storeActiveItemId && storeActiveItemId in entities
      ? storeActiveItemId
      : selectedId && selectedId in entities
        ? selectedId
        : (items[0]?.id ?? null);
  const entity = activeId ? entities[activeId] : undefined;
  const shape = EntityTemplateSchema.shape;

  const handleSelectNpc = (id: string): void => {
    setSelectedId(id);
    editorStore.selectItem(id);
  };

  const handleCreateNpc = async (): Promise<void> => {
    const rawId = await dialogService.prompt({
      title: 'New NPC Template',
      placeholder: 'e.g. town_blacksmith',
      confirmLabel: 'Create',
      validator: (val) => {
        const clean = val.trim();
        if (!/^[a-z0-9_-]+$/i.test(clean)) return 'Use letters, numbers, dashes, or underscores.';
        if (clean in entities) return `"${clean}" already exists.`;
        return null;
      }
    });
    if (!rawId) return;
    const cleanId = rawId.trim();
    const record = buildDefaultCampaignRecord('entities', cleanId);
    controller.applyOperations(
      buildSafeCategoryEntryAddOps(doc, 'entities', `/entities/${escapeJsonPointerSegment(cleanId)}`, record)
    );
    handleSelectNpc(cleanId);
  };

  const basePath = activeId ? `/entities/${escapeJsonPointerSegment(activeId)}` : '';
  const linkedOccupation = entity?.occupationId ? doc.occupations?.[entity.occupationId] : undefined;
  const resolvedScheduleId = entity?.scheduleId ?? linkedOccupation?.defaultScheduleTemplateId;
  const linkedSchedule = resolvedScheduleId ? doc.schedules?.[resolvedScheduleId] : undefined;
  const effectiveScheduleBlocks =
    entity?.scheduleOverrides && entity.scheduleOverrides.length > 0
      ? entity.scheduleOverrides
      : (linkedSchedule?.blocks ?? []);

  return (
    <WorkbenchShell
      title="NPC & Actor Workbench"
      description="Author identity, occupation, 24h routine, AI, dialogue, and tastes side-by-side."
      items={items}
      selectedId={activeId}
      rawCategoryKey="entities"
      whereUsedKind="entity"
      onSelectId={handleSelectNpc}
      onCreateNew={() => void handleCreateNpc()}
      createLabel="+ New NPC"
    >
      {!entity || !activeId ? (
        <div className="ui-editor-placeholder">
          <h3>No NPC Selected</h3>
          <p className="ui-editor-muted">Pick an entity on the left or click &quot;+ New NPC&quot; to begin.</p>
        </div>
      ) : (
        <div className="ui-editor-workbench__grid">
          <section className="ui-editor-workbench__card">
            <div className="ui-editor-workbench__card-header">
              <h4>Identity &amp; Appearance</h4>
              <div className="ui-editor-glyph-preview">
                <span
                  className="ui-editor-glyph-preview__swatch"
                  style={{ color: entity.fg || '#ffffff', backgroundColor: entity.bg || '#000000' }}
                >
                  {entity.glyph || '?'}
                </span>
              </div>
            </div>
            <WorkbenchFieldGroup
              controller={controller}
              shape={shape}
              record={entity}
              basePath={basePath}
              fields={IDENTITY_FIELDS}
              errors={errors}
            />
          </section>

          <section className="ui-editor-workbench__card">
            <div className="ui-editor-workbench__card-header">
              <h4>Routine, Occupation &amp; Labor</h4>
              {resolvedScheduleId ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    editorStore.navigateToPath(`/schedules/${escapeJsonPointerSegment(resolvedScheduleId)}`)
                  }
                >
                  Open Schedule →
                </Button>
              ) : null}
            </div>
            <Schedule24hStripWidget
              blocks={effectiveScheduleBlocks}
              title={
                entity.scheduleOverrides?.length
                  ? 'Entity Schedule Overrides'
                  : resolvedScheduleId
                    ? `Linked Schedule: ${resolvedScheduleId}`
                    : '24h Schedule Preview'
              }
            />
            <WorkbenchFieldGroup
              controller={controller}
              shape={shape}
              record={entity}
              basePath={basePath}
              fields={ROUTINE_FIELDS}
              errors={errors}
            />
          </section>

          <section className="ui-editor-workbench__card">
            <div className="ui-editor-workbench__card-header">
              <h4>AI &amp; Dialogue</h4>
              <div className="ui-editor-workbench__card-links">
                {entity.ai?.profileId ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => editorStore.navigateToPath(`/ai/${escapeJsonPointerSegment(entity.ai!.profileId)}`)}
                  >
                    Open AI →
                  </Button>
                ) : null}
                {entity.dialogueId ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      editorStore.navigateToPath(`/dialogues/${escapeJsonPointerSegment(entity.dialogueId!)}`)
                    }
                  >
                    Open Dialogue →
                  </Button>
                ) : null}
              </div>
            </div>
            <WorkbenchFieldGroup
              controller={controller}
              shape={shape}
              record={entity}
              basePath={basePath}
              fields={AI_DIALOGUE_FIELDS}
              errors={errors}
            />
          </section>

          <section className="ui-editor-workbench__card">
            <div className="ui-editor-workbench__card-header">
              <h4>Social, Preferences &amp; Ambitions</h4>
              {entity.preferencePoolId ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    editorStore.navigateToPath(`/preferencePools/${escapeJsonPointerSegment(entity.preferencePoolId!)}`)
                  }
                >
                  Open Pool →
                </Button>
              ) : null}
            </div>
            <WorkbenchFieldGroup
              controller={controller}
              shape={shape}
              record={entity}
              basePath={basePath}
              fields={SOCIAL_FIELDS}
              errors={errors}
            />
          </section>

          <section className="ui-editor-workbench__card">
            <div className="ui-editor-workbench__card-header">
              <h4>Combat, Ruleset &amp; Gear</h4>
            </div>
            <WorkbenchFieldGroup
              controller={controller}
              shape={shape}
              record={entity}
              basePath={basePath}
              fields={COMBAT_GEAR_FIELDS}
              errors={errors}
            />
          </section>

          <section className="ui-editor-workbench__card">
            <div className="ui-editor-workbench__card-header">
              <h4>Commerce &amp; Services</h4>
            </div>
            <WorkbenchFieldGroup
              controller={controller}
              shape={shape}
              record={entity}
              basePath={basePath}
              fields={COMMERCE_FIELDS}
              errors={errors}
            />
          </section>

          <section className="ui-editor-workbench__card">
            <div className="ui-editor-workbench__card-header">
              <h4>Husbandry &amp; Lifecycle</h4>
            </div>
            <WorkbenchFieldGroup
              controller={controller}
              shape={shape}
              record={entity}
              basePath={basePath}
              fields={HUSBANDRY_LIFECYCLE_FIELDS}
              errors={errors}
            />
          </section>

          <WorkbenchAdditionalFieldsCard
            controller={controller}
            shape={shape}
            record={entity}
            basePath={basePath}
            curatedKeys={NPC_CURATED_KEYS}
            hiddenKeys={HIDDEN_ID_KEYS}
            workbenchGroup="npc_workbench"
            errors={errors}
          />
        </div>
      )}
    </WorkbenchShell>
  );
}
