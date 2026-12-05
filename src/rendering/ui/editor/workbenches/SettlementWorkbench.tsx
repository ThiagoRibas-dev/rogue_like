import type { JSX } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import type { EditorController } from '../../../../editor/campaign_editor.ts';
import { buildDefaultCampaignRecord } from '../../../../editor/default_record_builder.ts';
import type { ValidationError } from '../../../../editor/validator/validator.types.ts';
import {
  DemographicProfileDefinitionSchema,
  SettlementCategoryDefinitionSchema
} from '../../../../types/campaign/settlement_demographics.ts';
import { dialogService } from '../../primitives/dialog_service.ts';
import { editorStore, escapeJsonPointerSegment, useEditorSelector } from '../editor_store.ts';
import {
  WorkbenchFieldGroup,
  WorkbenchLinkCard,
  WorkbenchShell,
  type WorkbenchFieldSpec,
  type WorkbenchListItem
} from './WorkbenchShell.tsx';

type DemoFieldKey = Extract<keyof typeof DemographicProfileDefinitionSchema.shape, string>;
type CatFieldKey = Extract<keyof typeof SettlementCategoryDefinitionSchema.shape, string>;

const DEMO_IDENTITY_FIELDS: ReadonlyArray<WorkbenchFieldSpec<DemoFieldKey>> = [
  { key: 'label', label: 'Profile Label' },
  { key: 'fallbackTemplateId', label: 'Fallback Resident Template' },
  { key: 'cohortTemplateByOccupation', label: 'Cohort Templates by Occupation' },
  { key: 'culturalTabooTags', label: 'Cultural Taboo Tags' }
];

const DEMO_ROSTER_FIELDS: ReadonlyArray<WorkbenchFieldSpec<DemoFieldKey>> = [
  { key: 'speciesWeights', label: 'Species Weights' },
  { key: 'occupationWeights', label: 'Occupation Weights' },
  { key: 'highestLevelNpcTable', label: 'Highest-Level NPC Dice Table' }
];

const CAT_TRADE_FIELDS: ReadonlyArray<WorkbenchFieldSpec<CatFieldKey>> = [
  { key: 'label', label: 'Category Label' },
  { key: 'minAdultPopulation', label: 'Min Adult Population' },
  { key: 'maxAdultPopulation', label: 'Max Adult Population' },
  { key: 'gpLimitInBaseUnits', label: 'GP Limit (Base Units)' },
  { key: 'readyCashFormulaDivisor', label: 'Ready Cash Divisor' }
];

const CAT_GARRISON_FIELDS: ReadonlyArray<WorkbenchFieldSpec<CatFieldKey>> = [
  { key: 'communityModifier', label: 'Community Modifier' },
  { key: 'garrisonRatio', label: 'Garrison Ratio' },
  { key: 'militiaRatio', label: 'Militia Ratio' },
  { key: 'highestLevelRollCount', label: 'Highest-Level Roll Count' }
];

/** Props for `<SettlementWorkbench />`. */
export interface SettlementWorkbenchProps {
  readonly controller: EditorController;
  readonly errors?: ReadonlyArray<ValidationError> | undefined;
}

type SettlementWorkbenchMode = 'demographicProfiles' | 'settlementCategories';

/**
 * Compound Settlement & Economy Workbench pairing Demographic Profiles, Settlement Size Tiers,
 * cohort entity mappings, Crops, and Civic Policies with 1-click raw tab links.
 */
export function SettlementWorkbench({ controller, errors }: SettlementWorkbenchProps): JSX.Element {
  const doc = controller.getDocument();
  const storeActiveItemId = useEditorSelector((s) => s.activeItemId);
  const [mode, setMode] = useState<SettlementWorkbenchMode>('demographicProfiles');
  const [selectedDemoId, setSelectedDemoId] = useState<string | null>(
    () => Object.keys(doc.demographicProfiles ?? {})[0] ?? null
  );
  const [selectedCatId, setSelectedCatId] = useState<string | null>(
    () => Object.keys(doc.settlementCategories ?? {})[0] ?? null
  );

  const demoDict = doc.demographicProfiles ?? {};
  const catDict = doc.settlementCategories ?? {};
  const cropsEntries = Object.entries(doc.crops ?? {});
  const policyEntries = Object.entries(doc.policies ?? {});

  const items = useMemo<ReadonlyArray<WorkbenchListItem>>(() => {
    if (mode === 'demographicProfiles') {
      return Object.entries(demoDict)
        .map(([id, prof]) => ({
          id,
          label: prof.label || id,
          subtitle: `${Object.keys(prof.occupationWeights ?? {}).length} jobs`
        }))
        .sort((a, b) => a.label.localeCompare(b.label));
    }
    return Object.entries(catDict)
      .map(([id, cat]) => ({
        id,
        label: cat.label || id,
        subtitle: `${cat.minAdultPopulation}–${cat.maxAdultPopulation} pop`
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [mode, demoDict, catDict]);

  const activeId =
    mode === 'demographicProfiles'
      ? storeActiveItemId && storeActiveItemId in demoDict
        ? storeActiveItemId
        : selectedDemoId && selectedDemoId in demoDict
          ? selectedDemoId
          : (items[0]?.id ?? null)
      : storeActiveItemId && storeActiveItemId in catDict
        ? storeActiveItemId
        : selectedCatId && selectedCatId in catDict
          ? selectedCatId
          : (items[0]?.id ?? null);

  const handleSelectId = (id: string): void => {
    if (mode === 'demographicProfiles') {
      setSelectedDemoId(id);
    } else {
      setSelectedCatId(id);
    }
    editorStore.selectItem(id);
  };

  const handleSwitchMode = (nextMode: SettlementWorkbenchMode): void => {
    setMode(nextMode);
    const nextId =
      nextMode === 'demographicProfiles'
        ? selectedDemoId && selectedDemoId in demoDict
          ? selectedDemoId
          : (Object.keys(demoDict)[0] ?? null)
        : selectedCatId && selectedCatId in catDict
          ? selectedCatId
          : (Object.keys(catDict)[0] ?? null);
    editorStore.selectItem(nextId);
  };

  const handleCreateNew = async (): Promise<void> => {
    const existing = mode === 'demographicProfiles' ? demoDict : catDict;
    const rawId = await dialogService.prompt({
      title: mode === 'demographicProfiles' ? 'New Demographic Profile' : 'New Settlement Category',
      placeholder: mode === 'demographicProfiles' ? 'e.g. frontier_mining_town' : 'e.g. small_city',
      confirmLabel: 'Create',
      validator: (val) => {
        const clean = val.trim();
        if (!/^[a-z0-9_-]+$/i.test(clean)) return 'Use letters, numbers, dashes, or underscores.';
        if (clean in existing) return `"${clean}" already exists.`;
        return null;
      }
    });
    if (!rawId) return;
    const cleanId = rawId.trim();
    const record = buildDefaultCampaignRecord(mode, cleanId);
    controller.applyOperations([{ op: 'add', path: `/${mode}/${escapeJsonPointerSegment(cleanId)}`, value: record }]);
    handleSelectId(cleanId);
  };

  const modeSelector = (
    <div className="ui-editor-segmented" role="tablist" aria-label="Settlement workbench view">
      <button
        type="button"
        role="tab"
        aria-selected={mode === 'demographicProfiles'}
        className={`ui-editor-segmented__btn${mode === 'demographicProfiles' ? ' is-active' : ''}`}
        onClick={() => handleSwitchMode('demographicProfiles')}
      >
        Demographics ({Object.keys(demoDict).length})
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={mode === 'settlementCategories'}
        className={`ui-editor-segmented__btn${mode === 'settlementCategories' ? ' is-active' : ''}`}
        onClick={() => handleSwitchMode('settlementCategories')}
      >
        Tiers ({Object.keys(catDict).length})
      </button>
    </div>
  );

  const demoShape = DemographicProfileDefinitionSchema.shape;
  const catShape = SettlementCategoryDefinitionSchema.shape;

  return (
    <WorkbenchShell
      title="Settlement & Economy Workbench"
      description="Tune demographic cohorts, settlement trade limits, crops, and civic policies."
      items={items}
      selectedId={activeId}
      rawCategoryKey={mode}
      whereUsedKind={mode === 'demographicProfiles' ? 'demographicProfile' : 'settlementCategory'}
      modeSelector={modeSelector}
      onSelectId={handleSelectId}
      onCreateNew={() => void handleCreateNew()}
      createLabel={mode === 'demographicProfiles' ? '+ New Profile' : '+ New Tier'}
    >
      {mode === 'demographicProfiles' && activeId && demoDict[activeId] ? (
        (() => {
          const prof = demoDict[activeId]!;
          const basePath = `/demographicProfiles/${escapeJsonPointerSegment(activeId)}`;
          return (
            <div className="ui-editor-workbench__grid">
              <section className="ui-editor-workbench__card">
                <div className="ui-editor-workbench__card-header">
                  <h4>Cohorts &amp; Cultural Identity</h4>
                </div>
                <WorkbenchFieldGroup
                  controller={controller}
                  shape={demoShape}
                  record={prof}
                  basePath={basePath}
                  fields={DEMO_IDENTITY_FIELDS}
                  errors={errors}
                />
              </section>

              <section className="ui-editor-workbench__card">
                <div className="ui-editor-workbench__card-header">
                  <h4>Demographics &amp; Class Roster</h4>
                </div>
                <WorkbenchFieldGroup
                  controller={controller}
                  shape={demoShape}
                  record={prof}
                  basePath={basePath}
                  fields={DEMO_ROSTER_FIELDS}
                  errors={errors}
                />
              </section>

              <WorkbenchLinkCard
                title="Crops & Agriculture"
                categoryKey="crops"
                openAllLabel="Open Crops →"
                emptyLabel="No crops authored in this campaign."
                entries={cropsEntries}
              />

              <WorkbenchLinkCard
                title="Civic Policies"
                categoryKey="policies"
                openAllLabel="Open Policies →"
                emptyLabel="No civic policies authored in this campaign."
                entries={policyEntries}
              />
            </div>
          );
        })()
      ) : mode === 'settlementCategories' && activeId && catDict[activeId] ? (
        (() => {
          const cat = catDict[activeId]!;
          const basePath = `/settlementCategories/${escapeJsonPointerSegment(activeId)}`;
          const midPop = Math.round((cat.minAdultPopulation + cat.maxAdultPopulation) / 2);
          const estReadyCash = Math.round((cat.gpLimitInBaseUnits * midPop) / Math.max(1, cat.readyCashFormulaDivisor));
          const estGarrison = Math.max(1, Math.round(midPop * cat.garrisonRatio));
          return (
            <div className="ui-editor-workbench__grid">
              <section className="ui-editor-workbench__card">
                <div className="ui-editor-workbench__card-header">
                  <h4>Trade Limits &amp; Population Bounds</h4>
                  <span className="ui-editor-muted ui-tabular">
                    Mid-pop ready cash ≈ {estReadyCash.toLocaleString()} · Garrison ≈ {estGarrison}
                  </span>
                </div>
                <WorkbenchFieldGroup
                  controller={controller}
                  shape={catShape}
                  record={cat}
                  basePath={basePath}
                  fields={CAT_TRADE_FIELDS}
                  errors={errors}
                />
              </section>

              <section className="ui-editor-workbench__card">
                <div className="ui-editor-workbench__card-header">
                  <h4>Garrison &amp; Highest-Level Rolls</h4>
                </div>
                <WorkbenchFieldGroup
                  controller={controller}
                  shape={catShape}
                  record={cat}
                  basePath={basePath}
                  fields={CAT_GARRISON_FIELDS}
                  errors={errors}
                />
              </section>
            </div>
          );
        })()
      ) : (
        <div className="ui-editor-placeholder">
          <h3>No Settlement Record Selected</h3>
          <p className="ui-editor-muted">Select a record on the left or create a new entry.</p>
        </div>
      )}
    </WorkbenchShell>
  );
}
