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
  WorkbenchFieldGroup,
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
  { key: 'deityAlignment', label: 'Alignment' },
  { key: 'favoredWeaponId', label: 'Favored Weapon' },
  { key: 'avatarTemplateId', label: 'Avatar Template' }
];

const DEITY_TENETS_FIELDS: ReadonlyArray<WorkbenchFieldSpec<DeityFieldKey>> = [
  { key: 'tabooTags', label: 'Taboo Tags' },
  { key: 'tagAffinities', label: 'Offering & Tag Affinities' },
  { key: 'acceptUnmatchedOfferings', label: 'Accept Unmatched Offerings' },
  { key: 'deedReactionRules', label: 'Edicts & Anathemas' }
];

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
  }, [mode, deities, lawProfiles]);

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
    controller.applyOperations([{ op: 'add', path: `/${mode}/${escapeJsonPointerSegment(cleanId)}`, value: record }]);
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
            controller.applyOperations([{ op: 'add', path: basePath, value: structuredClone(deity) }]);
          };
          if (isRulesetOnly) {
            return (
              <div className="ui-editor-workbench__grid">
                <section className="ui-editor-workbench__card">
                  <div className="ui-editor-workbench__card-header">
                    <h4>{deity.name || activeId} (Ruleset Default)</h4>
                    <Button size="sm" variant="primary" onClick={handleOverrideInCampaign}>
                      Override in Campaign
                    </Button>
                  </div>
                  <p className="ui-editor-muted">
                    Inherited from active ruleset ({doc.manifest.rulesetId}). Override to customize tenets, taboos,
                    offerings, or prayer interventions for this campaign.
                  </p>
                  <div className="ui-stack-sm">
                    <div>
                      <strong>Alignment:</strong> {deity.deityAlignment ?? 'Unspecified'}
                    </div>
                    <div>
                      <strong>Kind:</strong> {deity.patronKind}
                    </div>
                    {deity.title ? (
                      <div>
                        <strong>Title:</strong> {deity.title}
                      </div>
                    ) : null}
                  </div>
                </section>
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
