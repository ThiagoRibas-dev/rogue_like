import type { JSX } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import type { EditorController } from '../../../../editor/campaign_editor.ts';
import { buildDefaultCampaignRecord } from '../../../../editor/default_record_builder.ts';
import type { ValidationError } from '../../../../editor/validator/validator.types.ts';
import { DeityDefinitionSchema, LawProfileDefinitionSchema } from '../../../../types/campaign/social.ts';
import { resolveMergedDeitiesForCampaign } from '../../../../systems/religion/deity_registry.ts';
import { Button } from '../../primitives/Button.tsx';
import { dialogService } from '../../primitives/dialog_service.ts';
import { editorStore, escapeJsonPointerSegment, useEditorSelector } from '../editor_store.ts';
import {
  buildSafeCategoryEntryAddOps,
  WorkbenchAdditionalFieldsCard,
  WorkbenchFieldGroup,
  WorkbenchRulesetDefaultBanner,
  WorkbenchShell,
  type WorkbenchFieldSpec,
  type WorkbenchListItem
} from './WorkbenchShell.tsx';

type DeityFieldKey = Extract<keyof typeof DeityDefinitionSchema.shape, string>;
type LawFieldKey = Extract<keyof typeof LawProfileDefinitionSchema.shape, string>;

const DEITY_IDENTITY_FIELDS: ReadonlyArray<WorkbenchFieldSpec<DeityFieldKey>> = [
  { key: 'name', label: 'Deity Name' },
  { key: 'title', label: 'Epithet / Title' },
  { key: 'patronKind', label: 'Patron Kind' },
  { key: 'description', label: 'Description' },
  { key: 'symbol', label: 'Holy Symbol' },
  { key: 'portfolio', label: 'Portfolio' },
  { key: 'deityAlignment', label: 'Alignment' },
  { key: 'oneStepAlignmentRule', label: 'One-Step Alignment Rule' },
  { key: 'homePlane', label: 'Home Plane' },
  { key: 'allowedAlignments', label: 'Allowed Alignments' },
  { key: 'domains', label: 'Cleric Domains' },
  { key: 'favoredWeaponId', label: 'Favored Weapon' },
  { key: 'avatarTemplateId', label: 'Avatar Template' }
];

const DEITY_TENETS_FIELDS: ReadonlyArray<WorkbenchFieldSpec<DeityFieldKey>> = [
  { key: 'tabooTags', label: 'Taboo Tags' },
  { key: 'tagAffinities', label: 'Offering & Tag Affinities' },
  { key: 'acceptUnmatchedOfferings', label: 'Accept Unmatched Offerings' },
  { key: 'offeringValueWeight', label: 'Offering Value Weight' },
  { key: 'deedReactionRules', label: 'Edicts & Anathemas' }
];

const DEITY_BOONS_FIELDS: ReadonlyArray<WorkbenchFieldSpec<DeityFieldKey>> = [
  { key: 'favorTierBoons', label: 'Favor Tier Boons' },
  { key: 'altarTakeover', label: 'Altar Takeover Policy' },
  { key: 'prayerInterventions', label: 'Prayer Interventions' },
  { key: 'apostasyWrath', label: 'Apostasy & Desecration Wrath' },
  { key: 'whisperSnippets', label: 'Divine Whisper Snippets' }
];

const DEITY_CURATED_KEYS = new Set<string>(
  [...DEITY_IDENTITY_FIELDS, ...DEITY_TENETS_FIELDS, ...DEITY_BOONS_FIELDS].map((f) => f.key)
);

const LAW_JURISDICTION_FIELDS: ReadonlyArray<WorkbenchFieldSpec<LawFieldKey>> = [
  { key: 'name', label: 'Jurisdiction Name' },
  { key: 'factionId', label: 'Enforcing Faction' },
  { key: 'areaIds', label: 'Covered Areas' },
  { key: 'guardTagsAny', label: 'Guard Tags' },
  { key: 'contrabandItemTags', label: 'Contraband Item Tags' },
  { key: 'bribeMultiplier', label: 'Bribe Multiplier' },
  { key: 'bribeBaseDc', label: 'Bribe Base DC' }
];

const LAW_OFFENSE_FIELDS: ReadonlyArray<WorkbenchFieldSpec<LawFieldKey>> = [
  { key: 'offenses', label: 'Criminal Offenses' },
  { key: 'deedReactionRules', label: 'Deed Reaction Rules' }
];

const LAW_CURATED_KEYS = new Set<string>([...LAW_JURISDICTION_FIELDS, ...LAW_OFFENSE_FIELDS].map((f) => f.key));
const HIDDEN_ID_KEYS = new Set<string>(['id']);

/** Props for `<DeityLawWorkbench />`. */
export interface DeityLawWorkbenchProps {
  readonly controller: EditorController;
  readonly errors?: ReadonlyArray<ValidationError> | undefined;
}

type DeityLawMode = 'deities' | 'lawProfiles';

/**
 * Compound Deity, Religion & Law Workbench uniting pantheon tenets, taboos, offerings,
 * edicts/anathemas, and regional jurisdiction crime tariffs side-by-side.
 */
export function DeityLawWorkbench({ controller, errors }: DeityLawWorkbenchProps): JSX.Element {
  const doc = controller.getDocument();
  const storeActiveItemId = useEditorSelector((s) => s.activeItemId);
  const [mode, setMode] = useState<DeityLawMode>('deities');
  const [selectedDeityId, setSelectedDeityId] = useState<string | null>(
    () => Object.keys(doc.deities ?? {})[0] ?? null
  );
  const [selectedLawId, setSelectedLawId] = useState<string | null>(
    () => Object.keys(doc.lawProfiles ?? {})[0] ?? null
  );

  const campaignDeities = doc.deities ?? {};
  const deities = useMemo(() => resolveMergedDeitiesForCampaign(doc), [doc]);
  const lawProfiles = doc.lawProfiles ?? {};

  const items = useMemo<ReadonlyArray<WorkbenchListItem>>(() => {
    if (mode === 'deities') {
      return Object.entries(deities)
        .map(([id, d]) => {
          const isOverride = id in campaignDeities;
          return {
            id,
            label: isOverride ? d.name || id : `${d.name || id} [Ruleset]`,
            subtitle: [d.patronKind, d.deityAlignment, isOverride ? 'Campaign' : 'Ruleset'].filter(Boolean).join(' · ')
          };
        })
        .sort((a, b) => a.label.localeCompare(b.label));
    }
    return Object.entries(lawProfiles)
      .map(([id, law]) => ({
        id,
        label: law.name || id,
        subtitle: `${law.factionId} · ${law.offenses.length} offenses`
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [mode, deities, campaignDeities, lawProfiles]);

  const activeId =
    mode === 'deities'
      ? storeActiveItemId && storeActiveItemId in deities
        ? storeActiveItemId
        : selectedDeityId && selectedDeityId in deities
          ? selectedDeityId
          : (items[0]?.id ?? null)
      : storeActiveItemId && storeActiveItemId in lawProfiles
        ? storeActiveItemId
        : selectedLawId && selectedLawId in lawProfiles
          ? selectedLawId
          : (items[0]?.id ?? null);

  const handleSelectId = (id: string): void => {
    if (mode === 'deities') {
      setSelectedDeityId(id);
    } else {
      setSelectedLawId(id);
    }
    editorStore.selectItem(id);
  };

  const handleSwitchMode = (nextMode: DeityLawMode): void => {
    setMode(nextMode);
    const nextId =
      nextMode === 'deities'
        ? selectedDeityId && selectedDeityId in deities
          ? selectedDeityId
          : (Object.keys(deities)[0] ?? null)
        : selectedLawId && selectedLawId in lawProfiles
          ? selectedLawId
          : (Object.keys(lawProfiles)[0] ?? null);
    editorStore.selectItem(nextId);
  };

  const handleCreateNew = async (): Promise<void> => {
    const existing = mode === 'deities' ? deities : lawProfiles;
    const rawId = await dialogService.prompt({
      title: mode === 'deities' ? 'New Deity / Patron' : 'New Jurisdiction Law Profile',
      placeholder: mode === 'deities' ? 'e.g. solaris' : 'e.g. harbor_ward_law',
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
    <div className="ui-editor-segmented" role="tablist" aria-label="Deity and Law workbench view">
      <button
        type="button"
        role="tab"
        aria-selected={mode === 'deities'}
        className={`ui-editor-segmented__btn${mode === 'deities' ? ' is-active' : ''}`}
        onClick={() => handleSwitchMode('deities')}
      >
        Deities ({Object.keys(deities).length})
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={mode === 'lawProfiles'}
        className={`ui-editor-segmented__btn${mode === 'lawProfiles' ? ' is-active' : ''}`}
        onClick={() => handleSwitchMode('lawProfiles')}
      >
        Law Profiles ({Object.keys(lawProfiles).length})
      </button>
    </div>
  );

  const deityShape = DeityDefinitionSchema.shape;
  const lawShape = LawProfileDefinitionSchema.shape;

  return (
    <WorkbenchShell
      title="Deity & Law Workbench"
      description="Author divine portfolios, taboos, edicts, and regional crime enforcement."
      items={items}
      selectedId={activeId}
      rawCategoryKey={mode}
      whereUsedKind={mode === 'deities' ? 'deity' : 'lawProfile'}
      modeSelector={modeSelector}
      onSelectId={handleSelectId}
      onCreateNew={() => void handleCreateNew()}
      createLabel={mode === 'deities' ? '+ New Deity' : '+ New Law'}
    >
      {mode === 'deities' && activeId && deities[activeId] ? (
        (() => {
          const deity = deities[activeId]!;
          const isRulesetOnly = !(activeId in campaignDeities);
          const basePath = `/deities/${escapeJsonPointerSegment(activeId)}`;
          const handleOverrideInCampaign = (): void => {
            controller.applyOperations(buildSafeCategoryEntryAddOps(doc, 'deities', basePath, structuredClone(deity)));
          };
          if (isRulesetOnly) {
            return (
              <div className="ui-editor-workbench__grid">
                <WorkbenchRulesetDefaultBanner
                  title={deity.name || activeId}
                  rulesetId={doc.manifest.rulesetId ?? 'classic'}
                  description="Override to customize tenets, domains, taboos, offerings, boons, or prayer interventions for this campaign."
                  summaryRows={[
                    { label: 'Alignment', value: deity.deityAlignment ?? 'Unspecified' },
                    { label: 'Kind', value: deity.patronKind },
                    ...(deity.title ? [{ label: 'Title', value: deity.title }] : []),
                    ...(deity.domains && deity.domains.length > 0
                      ? [{ label: 'Domains', value: deity.domains.join(', ') }]
                      : [])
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
                  <h4>Divine Identity &amp; Portfolio</h4>
                </div>
                <WorkbenchFieldGroup
                  controller={controller}
                  shape={deityShape}
                  record={deity}
                  basePath={basePath}
                  fields={DEITY_IDENTITY_FIELDS}
                  errors={errors}
                />
              </section>

              <section className="ui-editor-workbench__card">
                <div className="ui-editor-workbench__card-header">
                  <h4>Offerings, Taboos &amp; Edicts</h4>
                </div>
                <WorkbenchFieldGroup
                  controller={controller}
                  shape={deityShape}
                  record={deity}
                  basePath={basePath}
                  fields={DEITY_TENETS_FIELDS}
                  errors={errors}
                />
              </section>

              <section className="ui-editor-workbench__card">
                <div className="ui-editor-workbench__card-header">
                  <h4>Divine Boons, Prayer &amp; Wrath</h4>
                </div>
                <WorkbenchFieldGroup
                  controller={controller}
                  shape={deityShape}
                  record={deity}
                  basePath={basePath}
                  fields={DEITY_BOONS_FIELDS}
                  errors={errors}
                />
              </section>

              <WorkbenchAdditionalFieldsCard
                controller={controller}
                shape={deityShape}
                record={deity}
                basePath={basePath}
                curatedKeys={DEITY_CURATED_KEYS}
                hiddenKeys={HIDDEN_ID_KEYS}
                workbenchGroup="deity_law_workbench"
                errors={errors}
              />
            </div>
          );
        })()
      ) : mode === 'lawProfiles' && activeId && lawProfiles[activeId] ? (
        (() => {
          const law = lawProfiles[activeId]!;
          const basePath = `/lawProfiles/${escapeJsonPointerSegment(activeId)}`;
          return (
            <div className="ui-editor-workbench__grid">
              <section className="ui-editor-workbench__card">
                <div className="ui-editor-workbench__card-header">
                  <h4>Jurisdiction &amp; Enforcement</h4>
                  <Button size="sm" variant="ghost" onClick={() => editorStore.navigateToPath('/factions')}>
                    Open Factions →
                  </Button>
                </div>
                <WorkbenchFieldGroup
                  controller={controller}
                  shape={lawShape}
                  record={law}
                  basePath={basePath}
                  fields={LAW_JURISDICTION_FIELDS}
                  errors={errors}
                />
              </section>

              <section className="ui-editor-workbench__card">
                <div className="ui-editor-workbench__card-header">
                  <h4>Criminal Offenses &amp; Civic Reactions</h4>
                </div>
                <WorkbenchFieldGroup
                  controller={controller}
                  shape={lawShape}
                  record={law}
                  basePath={basePath}
                  fields={LAW_OFFENSE_FIELDS}
                  errors={errors}
                />
              </section>

              <WorkbenchAdditionalFieldsCard
                controller={controller}
                shape={lawShape}
                record={law}
                basePath={basePath}
                curatedKeys={LAW_CURATED_KEYS}
                hiddenKeys={HIDDEN_ID_KEYS}
                workbenchGroup="deity_law_workbench"
                errors={errors}
              />
            </div>
          );
        })()
      ) : (
        <div className="ui-editor-placeholder">
          <h3>No Deity or Law Profile Selected</h3>
          <p className="ui-editor-muted">Choose an entry on the left or create a new definition.</p>
        </div>
      )}
    </WorkbenchShell>
  );
}
