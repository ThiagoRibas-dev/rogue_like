import type { JSX } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import type { EditorController } from '../../../../editor/campaign_editor.ts';
import {
  buildDefaultCampaignRecord,
  buildDefaultValueForZodSchema
} from '../../../../editor/default_record_builder.ts';
import type { ValidationError } from '../../../../editor/validator/validator.types.ts';
import {
  resolveMergedDemographicProfilesForCampaign,
  resolveMergedSettlementCategoriesForCampaign
} from '../../../../systems/macro/settlement_registry.ts';
import { MacroWorldConfigSchema } from '../../../../types/campaign/meta.ts';
import {
  DemographicProfileDefinitionSchema,
  SettlementCategoryDefinitionSchema
} from '../../../../types/campaign/settlement_demographics.ts';
import { Button } from '../../primitives/Button.tsx';
import { dialogService } from '../../primitives/dialog_service.ts';
import { editorStore, escapeJsonPointerSegment, useEditorSelector } from '../editor_store.ts';
import {
  buildSafeCategoryEntryAddOps,
  WorkbenchAdditionalFieldsCard,
  WorkbenchFieldGroup,
  WorkbenchLinkCard,
  WorkbenchRulesetDefaultBanner,
  WorkbenchShell,
  type WorkbenchFieldSpec,
  type WorkbenchListItem
} from './WorkbenchShell.tsx';

type DemoFieldKey = Extract<keyof typeof DemographicProfileDefinitionSchema.shape, string>;
type CatFieldKey = Extract<keyof typeof SettlementCategoryDefinitionSchema.shape, string>;
type MacroFieldKey = Extract<keyof typeof MacroWorldConfigSchema.shape, string>;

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

const DEMO_CURATED_KEYS = new Set<string>([...DEMO_IDENTITY_FIELDS, ...DEMO_ROSTER_FIELDS].map((f) => f.key));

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

const CAT_CURATED_KEYS = new Set<string>([...CAT_TRADE_FIELDS, ...CAT_GARRISON_FIELDS].map((f) => f.key));

const MACRO_WORLD_DEFAULTS_FIELDS: ReadonlyArray<WorkbenchFieldSpec<MacroFieldKey>> = [
  { key: 'enabled', label: 'Enable Macro World Simulation' },
  { key: 'worldSeed', label: 'World Seed' },
  { key: 'defaultSettlementCategoryId', label: 'Default Settlement Category' },
  { key: 'defaultDemographicProfileId', label: 'Default Demographic Profile' }
];

const MACRO_WORLD_SITES_FIELDS: ReadonlyArray<WorkbenchFieldSpec<MacroFieldKey>> = [
  { key: 'authoredSites', label: 'Authored Sites' },
  { key: 'civilizedFactionIds', label: 'Civilized Factions' }
];

const MACRO_CURATED_KEYS = new Set<string>(
  [...MACRO_WORLD_DEFAULTS_FIELDS, ...MACRO_WORLD_SITES_FIELDS].map((f) => f.key)
);

const HIDDEN_ID_KEYS = new Set<string>(['id']);

/** Props for `<SettlementWorkbench />`. */
export interface SettlementWorkbenchProps {
  readonly controller: EditorController;
  readonly errors?: ReadonlyArray<ValidationError> | undefined;
}

type SettlementWorkbenchMode = 'demographicProfiles' | 'settlementCategories' | 'macroWorld';

/**
 * Compound Settlement & Economy Workbench pairing merged ruleset + campaign Demographic Profiles,
 * Settlement Size Tiers, Macro World authored sites/civilized factions, Crops, and Civic Policies
 * with 1-click raw tab links and automatic fallback schema fields.
 */
export function SettlementWorkbench({ controller, errors }: SettlementWorkbenchProps): JSX.Element {
  const doc = controller.getDocument();
  const storeActiveItemId = useEditorSelector((s) => s.activeItemId);
  const [mode, setMode] = useState<SettlementWorkbenchMode>('demographicProfiles');

  const campaignDemoDict = doc.demographicProfiles ?? {};
  const campaignCatDict = doc.settlementCategories ?? {};
  const demoDict = useMemo(() => resolveMergedDemographicProfilesForCampaign(doc), [doc]);
  const catDict = useMemo(() => resolveMergedSettlementCategoriesForCampaign(doc), [doc]);
  const cropsEntries = Object.entries(doc.crops ?? {});
  const policyEntries = Object.entries(doc.policies ?? {});

  const [selectedDemoId, setSelectedDemoId] = useState<string | null>(() => Object.keys(demoDict)[0] ?? null);
  const [selectedCatId, setSelectedCatId] = useState<string | null>(() => Object.keys(catDict)[0] ?? null);

  const items = useMemo<ReadonlyArray<WorkbenchListItem>>(() => {
    if (mode === 'demographicProfiles') {
      return Object.entries(demoDict)
        .map(([id, prof]) => {
          const isOverride = id in campaignDemoDict;
          return {
            id,
            label: isOverride ? prof.label || id : `${prof.label || id} [Ruleset]`,
            subtitle: [
              `${Object.keys(prof.occupationWeights ?? {}).length} jobs`,
              isOverride ? 'Campaign' : 'Ruleset'
            ].join(' · ')
          };
        })
        .sort((a, b) => a.label.localeCompare(b.label));
    }
    if (mode === 'settlementCategories') {
      return Object.entries(catDict)
        .map(([id, cat]) => {
          const isOverride = id in campaignCatDict;
          return {
            id,
            label: isOverride ? cat.label || id : `${cat.label || id} [Ruleset]`,
            subtitle: [
              `${cat.minAdultPopulation}–${cat.maxAdultPopulation} pop`,
              isOverride ? 'Campaign' : 'Ruleset'
            ].join(' · ')
          };
        })
        .sort((a, b) => a.label.localeCompare(b.label));
    }
    return [
      {
        id: 'macroWorld',
        label: 'Macro World & Sites',
        subtitle: doc.rules.macroWorld?.enabled ? 'Enabled' : 'Disabled / Unconfigured'
      }
    ];
  }, [mode, demoDict, catDict, campaignDemoDict, campaignCatDict, doc.rules.macroWorld?.enabled]);

  const activeId =
    mode === 'demographicProfiles'
      ? storeActiveItemId && storeActiveItemId in demoDict
        ? storeActiveItemId
        : selectedDemoId && selectedDemoId in demoDict
          ? selectedDemoId
          : (items[0]?.id ?? null)
      : mode === 'settlementCategories'
        ? storeActiveItemId && storeActiveItemId in catDict
          ? storeActiveItemId
          : selectedCatId && selectedCatId in catDict
            ? selectedCatId
            : (items[0]?.id ?? null)
        : 'macroWorld';

  const handleSelectId = (id: string): void => {
    if (mode === 'demographicProfiles') {
      setSelectedDemoId(id);
    } else if (mode === 'settlementCategories') {
      setSelectedCatId(id);
    }
    editorStore.selectItem(id);
  };

  const handleSwitchMode = (nextMode: SettlementWorkbenchMode): void => {
    setMode(nextMode);
    if (nextMode === 'macroWorld') {
      editorStore.selectItem('macroWorld');
      return;
    }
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
    if (mode === 'macroWorld') return;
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
    controller.applyOperations(
      buildSafeCategoryEntryAddOps(doc, mode, `/${mode}/${escapeJsonPointerSegment(cleanId)}`, record)
    );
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
      <button
        type="button"
        role="tab"
        aria-selected={mode === 'macroWorld'}
        className={`ui-editor-segmented__btn${mode === 'macroWorld' ? ' is-active' : ''}`}
        onClick={() => handleSwitchMode('macroWorld')}
      >
        Macro World
      </button>
    </div>
  );

  const demoShape = DemographicProfileDefinitionSchema.shape;
  const catShape = SettlementCategoryDefinitionSchema.shape;
  const macroShape = MacroWorldConfigSchema.shape;

  return (
    <WorkbenchShell
      title="Settlement & Economy Workbench"
      description="Tune demographic cohorts, settlement trade limits, macro world sites, crops, and civic policies."
      items={items}
      selectedId={activeId}
      rawCategoryKey={mode === 'macroWorld' ? 'rules' : mode}
      whereUsedKind={
        mode === 'demographicProfiles'
          ? 'demographicProfile'
          : mode === 'settlementCategories'
            ? 'settlementCategory'
            : undefined
      }
      modeSelector={modeSelector}
      onSelectId={handleSelectId}
      onCreateNew={mode === 'macroWorld' ? undefined : () => void handleCreateNew()}
      createLabel={mode === 'demographicProfiles' ? '+ New Profile' : '+ New Tier'}
    >
      {mode === 'demographicProfiles' && activeId && demoDict[activeId] ? (
        (() => {
          const prof = demoDict[activeId]!;
          const isRulesetOnly = !(activeId in campaignDemoDict);
          const basePath = `/demographicProfiles/${escapeJsonPointerSegment(activeId)}`;
          const handleOverrideInCampaign = (): void => {
            controller.applyOperations(
              buildSafeCategoryEntryAddOps(doc, 'demographicProfiles', basePath, structuredClone(prof))
            );
          };
          if (isRulesetOnly) {
            return (
              <div className="ui-editor-workbench__grid">
                <WorkbenchRulesetDefaultBanner
                  title={prof.label || activeId}
                  rulesetId={doc.manifest.rulesetId ?? 'classic'}
                  description="Override to customize cohort templates, species/occupation weights, or highest-level NPC tables for this campaign."
                  summaryRows={[
                    { label: 'Fallback Template', value: prof.fallbackTemplateId ?? 'Unspecified' },
                    { label: 'Occupations', value: String(Object.keys(prof.occupationWeights ?? {}).length) },
                    { label: 'Species Entries', value: String(Object.keys(prof.speciesWeights ?? {}).length) }
                  ]}
                  onOverride={handleOverrideInCampaign}
                />
              </div>
            );
          }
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

              <WorkbenchAdditionalFieldsCard
                controller={controller}
                shape={demoShape}
                record={prof}
                basePath={basePath}
                curatedKeys={DEMO_CURATED_KEYS}
                hiddenKeys={HIDDEN_ID_KEYS}
                workbenchGroup="settlement_workbench"
                errors={errors}
              />
            </div>
          );
        })()
      ) : mode === 'settlementCategories' && activeId && catDict[activeId] ? (
        (() => {
          const cat = catDict[activeId]!;
          const isRulesetOnly = !(activeId in campaignCatDict);
          const basePath = `/settlementCategories/${escapeJsonPointerSegment(activeId)}`;
          const handleOverrideInCampaign = (): void => {
            controller.applyOperations(
              buildSafeCategoryEntryAddOps(doc, 'settlementCategories', basePath, structuredClone(cat))
            );
          };
          if (isRulesetOnly) {
            return (
              <div className="ui-editor-workbench__grid">
                <WorkbenchRulesetDefaultBanner
                  title={cat.label || activeId}
                  rulesetId={doc.manifest.rulesetId ?? 'classic'}
                  description="Override to customize population bounds, GP limits, ready-cash divisors, or garrison ratios for this campaign."
                  summaryRows={[
                    { label: 'Population Bounds', value: `${cat.minAdultPopulation}–${cat.maxAdultPopulation}` },
                    { label: 'GP Limit (Base Units)', value: cat.gpLimitInBaseUnits.toLocaleString() },
                    { label: 'Garrison Ratio', value: String(cat.garrisonRatio) }
                  ]}
                  onOverride={handleOverrideInCampaign}
                />
              </div>
            );
          }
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

              <WorkbenchAdditionalFieldsCard
                controller={controller}
                shape={catShape}
                record={cat}
                basePath={basePath}
                curatedKeys={CAT_CURATED_KEYS}
                hiddenKeys={HIDDEN_ID_KEYS}
                workbenchGroup="settlement_workbench"
                errors={errors}
              />
            </div>
          );
        })()
      ) : mode === 'macroWorld' ? (
        (() => {
          const macro = doc.rules.macroWorld;
          const basePath = '/rules/macroWorld';
          if (!macro) {
            return (
              <div className="ui-editor-workbench__grid">
                <section className="ui-editor-workbench__card">
                  <div className="ui-editor-workbench__card-header">
                    <h4>Macro World Configuration</h4>
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() =>
                        controller.applyOperations([
                          {
                            op: 'add',
                            path: basePath,
                            value: buildDefaultValueForZodSchema(MacroWorldConfigSchema)
                          }
                        ])
                      }
                    >
                      Enable Macro World Config
                    </Button>
                  </div>
                  <p className="ui-editor-muted">
                    Initialize <code>rules.macroWorld</code> to author macro sites, civilized factions, world defaults,
                    and wild ecology rules.
                  </p>
                </section>
              </div>
            );
          }
          return (
            <div className="ui-editor-workbench__grid">
              <section className="ui-editor-workbench__card">
                <div className="ui-editor-workbench__card-header">
                  <h4>World Defaults</h4>
                </div>
                <WorkbenchFieldGroup
                  controller={controller}
                  shape={macroShape}
                  record={macro}
                  basePath={basePath}
                  fields={MACRO_WORLD_DEFAULTS_FIELDS}
                  errors={errors}
                />
              </section>

              <section className="ui-editor-workbench__card">
                <div className="ui-editor-workbench__card-header">
                  <h4>Authored Sites &amp; Civilized Factions</h4>
                </div>
                <WorkbenchFieldGroup
                  controller={controller}
                  shape={macroShape}
                  record={macro}
                  basePath={basePath}
                  fields={MACRO_WORLD_SITES_FIELDS}
                  errors={errors}
                />
              </section>

              <WorkbenchAdditionalFieldsCard
                controller={controller}
                shape={macroShape}
                record={macro}
                basePath={basePath}
                curatedKeys={MACRO_CURATED_KEYS}
                workbenchGroup="settlement_workbench"
                errors={errors}
              />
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
