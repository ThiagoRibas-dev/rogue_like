import { describe, expect, it } from 'bun:test';
import { Window } from 'happy-dom';
import { h, render } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { z } from 'zod';
import { DND35E_DEFAULT_FRIENDLY_FIRE_POLICY } from '../../src/constants/friendly_fire.constants.ts';
import { createBlankSlateCampaign } from '../../src/editor/blank_slate_campaign.ts';
import { CampaignEditor } from '../../src/editor/campaign_editor.ts';
import { auditCampaignLinks } from '../../src/editor/campaign_link_auditor.ts';
import { validateCampaign } from '../../src/editor/campaign_validator.ts';
import { buildDefaultCampaignRecord, buildDefaultValueForZodSchema } from '../../src/editor/default_record_builder.ts';
import { buildReferenceIndex, queryUsages } from '../../src/editor/reference_index.ts';
import {
  formatSystemContentSelectOptions,
  getCampaignSchemaMetaIndexForRuleset,
  resolveCartridgeReferenceOptions,
  resolveCartridgeSchemaForPath
} from '../../src/editor/ruleset_editor_bridge.ts';
import { collapsePath, expandAncestors } from '../../src/editor/validation_navigator.ts';
import { buildValidationQuickFixes } from '../../src/editor/validation_quick_fixes.ts';
import type { ValidationError } from '../../src/editor/validator/validator.types.ts';
import { ZodFormRenderer } from '../../src/rendering/ui/editor/forms/ZodFormRenderer.tsx';
import { ZodRecordEditor } from '../../src/rendering/ui/editor/forms/ZodRecordEditor.tsx';
import { ZodUnionEditor } from '../../src/rendering/ui/editor/forms/ZodUnionEditor.tsx';
import { unwrapZodFieldSchema } from '../../src/rendering/ui/editor/forms/zod_form_helpers.ts';
import { DeityLawWorkbench } from '../../src/rendering/ui/editor/workbenches/DeityLawWorkbench.tsx';
import { NpcWorkbench } from '../../src/rendering/ui/editor/workbenches/NpcWorkbench.tsx';
import { SettlementWorkbench } from '../../src/rendering/ui/editor/workbenches/SettlementWorkbench.tsx';
import {
  buildSafeCategoryEntryAddOps,
  WorkbenchAdditionalFieldsCard
} from '../../src/rendering/ui/editor/workbenches/WorkbenchShell.tsx';
import { getReferenceOptions } from '../../src/rendering/ui/ui_utils.ts';
import {
  DEFAULT_DND35E_RULESET_OPTIONS,
  RawAbilityScoresSchema
} from '../../src/rulesets/dnd35e/types/system/base_system.types.ts';
import { DnD35ModifierTagConditionSchema } from '../../src/rulesets/dnd35e/types/system/effect_system.types.ts';
import { DnD35EntityTemplateRulesetDataSchema } from '../../src/rulesets/dnd35e/types/system/entity_ruleset_data.types.ts';
import { DnD35ArmorStatsSchema } from '../../src/rulesets/dnd35e/types/system/item_system.types.ts';
import { CampaignCategorySchemas } from '../../src/types/campaign.types.ts';
import { ComponentType } from '../../src/types/components.types.ts';
import { applyPatch } from '../../src/utils/json-patch.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function setupDomEnv(): {
  readonly domWindow: Window;
  readonly container: HTMLElement;
  readonly cleanup: () => Promise<void>;
} {
  const domWindow = new Window({ url: 'http://localhost:3000/' });
  const g = globalThis as Record<string, unknown>;
  const backup = {
    window: g['window'],
    document: g['document'],
    navigator: g['navigator'],
    HTMLElement: g['HTMLElement'],
    requestAnimationFrame: g['requestAnimationFrame'],
    cancelAnimationFrame: g['cancelAnimationFrame']
  };
  g['window'] = domWindow;
  g['document'] = domWindow.document;
  g['navigator'] = domWindow.navigator;
  g['HTMLElement'] = domWindow.HTMLElement;
  g['requestAnimationFrame'] = (cb: FrameRequestCallback): number => {
    cb(0);
    return 1;
  };
  g['cancelAnimationFrame'] = (): void => {};

  domWindow.document.body.innerHTML = '<div id="root"></div>';
  const container = domWindow.document.getElementById('root') as unknown as HTMLElement;

  const cleanup = async (): Promise<void> => {
    render(null, container);
    await new Promise<void>((resolve) => setTimeout(resolve, 25));
    await domWindow.happyDOM.close();
    g['window'] = backup.window;
    g['document'] = backup.document;
    g['navigator'] = backup.navigator;
    g['HTMLElement'] = backup.HTMLElement;
    g['requestAnimationFrame'] = backup.requestAnimationFrame;
    g['cancelAnimationFrame'] = backup.cancelAnimationFrame;
  };
  return { domWindow, container, cleanup };
}

describe('Milestone 226 — Schema-Driven Cartridge Editor IoC, Auto-Typed rulesetData & Self-Updating Workbenches', () => {
  it('delegates blank-slate campaign seeds via RulesetContract.createBlankSlateSeed() and validates cleanly', async () => {
    const classic = createBlankSlateCampaign('classic');
    expect(classic.manifest.rulesetId).toBe('classic');
    expect(classic.entities['player']?.equipmentSlots).toEqual(['head', 'torso', 'hand']);
    expect(classic.entities['goblin']).toBeDefined();
    const classicReport = await validateCampaign(classic, { includeFuzzer: false });
    expect(classicReport.errors).toEqual([]);
    const classicState = buildGameState(classic);
    expect(classicState.campaign.manifest.rulesetId).toBe('classic');
    expect(Array.from(classicState.components.values()).some((bag) => ComponentType.Player in bag)).toBe(true);
    expect(classicState.currentAreaId).toBe(classic.rules.map.startingAreaId);

    const dndSysContent = loadCampaignFromDisk('dnd35e-crypt').systemContent;
    const dndDoc = createBlankSlateCampaign('dnd35e', dndSysContent);
    expect(dndDoc.manifest.rulesetId).toBe('dnd35e');
    expect(dndDoc.entities['player']?.bodyPlanId).toBe('humanoid_biped');
    expect(dndDoc.entities['player']?.archetypeId).toBe('player');
    expect(dndDoc.entities['player']?.equipmentSlots).toEqual([
      'head',
      'neck',
      'torso',
      'waist',
      'back',
      'arm',
      'arm',
      'hand',
      'hand',
      'finger',
      'finger',
      'leg',
      'foot'
    ]);
    expect(dndDoc.entities['skeleton']).toBeDefined();
    expect(dndDoc.rules.combat.friendlyFirePolicy).toEqual(DND35E_DEFAULT_FRIENDLY_FIRE_POLICY);
    expect(dndDoc.rules.rulesetOptions).toEqual(DEFAULT_DND35E_RULESET_OPTIONS);
    const dndReport = await validateCampaign(dndDoc, { includeFuzzer: false });
    expect(dndReport.errors).toEqual([]);
    const dndState = buildGameState(dndDoc);
    expect(dndState.campaign.manifest.rulesetId).toBe('dnd35e');
    expect(Array.from(dndState.components.values()).some((bag) => ComponentType.Player in bag)).toBe(true);
    expect(dndState.currentAreaId).toBe(dndDoc.rules.map.startingAreaId);
  });

  it('auto-indexes doc.systemContent dictionaries dynamically without hardcoded switches', () => {
    const doc = loadCampaignFromDisk('dnd35e-crypt', { deepClone: true });
    for (const kind of ['spell', 'feat', 'race', 'class', 'domain'] as const) {
      const opts = resolveCartridgeReferenceOptions(doc, kind);
      expect(opts).not.toBeNull();
      expect(opts!.length).toBeGreaterThan(0);
    }

    // Synthetic mod dictionary added purely in JSON/data must immediately resolve via pluralization
    const sysContent = (doc.systemContent ?? {}) as Record<string, unknown>;
    doc.systemContent = {
      ...sysContent,
      invocations: {
        eldritch_blast: { id: 'eldritch_blast', name: 'Eldritch Blast' },
        dark_ones_own_luck: { id: 'dark_ones_own_luck', name: "Dark One's Own Luck" }
      }
    };
    const invocationOpts = getReferenceOptions('', doc, '', 'invocation');
    expect(invocationOpts).not.toBeNull();
    expect(invocationOpts!.some((o) => o.value === 'eldritch_blast')).toBe(true);
    expect(invocationOpts!.some((o) => o.value === 'dark_ones_own_luck')).toBe(true);
    expect(invocationOpts!.some((o) => o.label.includes('Eldritch Blast'))).toBe(true);
  });

  it('maintains spell:<id> parity between effect dropdown options and auditCampaignLinks()', () => {
    const doc = loadCampaignFromDisk('dnd35e-crypt', { deepClone: true });
    const spellsDict = (doc.systemContent as Record<string, unknown>)['spells'] as Record<string, unknown>;
    const firstSpellId = Object.keys(spellsDict)[0]!;
    expect(firstSpellId).toBeTruthy();

    const effectOpts = getReferenceOptions('effectId', doc, '/items/test_wand/effectId', 'effect');
    expect(effectOpts).not.toBeNull();
    expect(effectOpts!.some((o) => o.value === `spell:${firstSpellId}`)).toBe(true);

    // Valid spell:<id> reference passes link audit
    doc.items['test_wand_valid'] = {
      id: 'test_wand_valid',
      name: 'Valid Spell Wand',
      glyph: '/',
      fg: '#ffffff',
      bg: '#000000',
      tags: ['wand'],
      zappable: {
        effectId: `spell:${firstSpellId}`,
        charges: 5
      }
    };
    const validErrors: ValidationError[] = [];
    auditCampaignLinks(doc, validErrors);
    expect(validErrors.some((e) => e.path.includes('test_wand_valid'))).toBe(false);

    // Invalid spell:<id> reference is flagged by link audit
    doc.items['test_wand_invalid'] = {
      id: 'test_wand_invalid',
      name: 'Broken Spell Wand',
      glyph: '/',
      fg: '#ff0000',
      bg: '#000000',
      tags: ['wand'],
      zappable: {
        effectId: 'spell:nonexistent_spell_xyz',
        charges: 5
      }
    };
    const invalidErrors: ValidationError[] = [];
    auditCampaignLinks(doc, invalidErrors);
    expect(
      invalidErrors.some((e) => e.path.includes('test_wand_invalid') && e.message.includes('nonexistent_spell_xyz'))
    ).toBe(true);
  });

  it('validates all real campaign entities against DnD35EntityTemplateRulesetDataSchema without stripping keys', () => {
    for (const campId of ['dnd35e-crypt', 'realms-of-shroudgarde', 'default'] as const) {
      const doc = loadCampaignFromDisk(campId);
      for (const [entityId, entity] of Object.entries(doc.entities)) {
        if (!entity.rulesetData) continue;
        const parsed = DnD35EntityTemplateRulesetDataSchema.safeParse(entity.rulesetData);
        if (!parsed.success) {
          throw new Error(`Entity "${entityId}" in "${campId}" failed schema: ${parsed.error.message}`);
        }
        // Passthrough invariant: no authored keys may be silently dropped
        for (const key of Object.keys(entity.rulesetData)) {
          expect(Object.prototype.hasOwnProperty.call(parsed.data, key)).toBe(true);
        }
      }
    }
  });

  it('overlays Cartridge schemas for typed ZodFormRenderer forms on rulesetData, rulesetOptions, and items', () => {
    const doc = loadCampaignFromDisk('dnd35e-crypt', { deepClone: true });
    const editor = new CampaignEditor(doc);

    try {
      const rulesetDataSchema = resolveCartridgeSchemaForPath(
        '/entities/player/rulesetData',
        CampaignCategorySchemas.entities.shape.rulesetData,
        'dnd35e'
      );
      expect(rulesetDataSchema).not.toBe(CampaignCategorySchemas.entities.shape.rulesetData);

      expandAncestors('/entities/player/rulesetData');
      expandAncestors('/entities/player/rulesetData/x');
      const rulesetDataHtml = renderToString(
        h(ZodFormRenderer, {
          controller: editor,
          schema: CampaignCategorySchemas.entities.shape.rulesetData,
          value: {
            raceId: 'human',
            classLevels: [{ classId: 'fighter', levels: 2 }],
            feats: ['power_attack']
          },
          basePath: '/entities/player/rulesetData'
        })
      );
      expect(rulesetDataHtml).toContain('Race');
      expect(rulesetDataHtml).toContain('Class Levels (Authoring)');
      expect(rulesetDataHtml).toContain('Feats');
      expect(rulesetDataHtml).not.toContain('<textarea');

      const rulesetOptionsHtml = renderToString(
        h(ZodFormRenderer, {
          controller: editor,
          schema: CampaignCategorySchemas.rules.shape.rulesetOptions,
          value: DEFAULT_DND35E_RULESET_OPTIONS,
          basePath: '/rules/rulesetOptions'
        })
      );
      expect(rulesetOptionsHtml).toContain('data-field-path="/rules/rulesetOptions');
      expect(rulesetOptionsHtml).not.toContain('<textarea');

      const firstItemId = Object.keys(doc.items)[0]!;
      const itemSchema = resolveCartridgeSchemaForPath(
        `/items/${firstItemId}`,
        CampaignCategorySchemas.items,
        'dnd35e'
      );
      expect(itemSchema).not.toBe(CampaignCategorySchemas.items);

      const itemHtml = renderToString(
        h(ZodFormRenderer, {
          controller: editor,
          schema: CampaignCategorySchemas.items,
          value: {
            ...doc.items[firstItemId],
            weaponStats: {
              damageDice: '1d8',
              threatRange: 19,
              criticalMultiplier: 2,
              damageTypes: ['slashing'],
              category: 'martial',
              handedness: 'one_handed',
              weightClass: 'medium'
            }
          },
          basePath: `/items/${firstItemId}`
        })
      );
      expect(itemHtml).toContain('weaponStats');
      expect(itemHtml).not.toContain('No structured editor');
    } finally {
      collapsePath('/entities/player/rulesetData');
      editor.dispose();
    }
  });

  it('indexes nested rulesetData references in buildReferenceIndex() via Cartridge AST overlay', () => {
    const doc = loadCampaignFromDisk('dnd35e-crypt', { deepClone: true });
    const metaIdx = getCampaignSchemaMetaIndexForRuleset('dnd35e');
    expect(metaIdx).toBeDefined();

    const firstRaceId = Object.keys((doc.systemContent as Record<string, Record<string, unknown>>)['races'] ?? {})[0]!;
    const firstFeatId = Object.keys((doc.systemContent as Record<string, Record<string, unknown>>)['feats'] ?? {})[0]!;
    const targetEntityId = Object.keys(doc.entities)[0]!;

    doc.entities[targetEntityId] = {
      ...doc.entities[targetEntityId]!,
      rulesetData: {
        ...(doc.entities[targetEntityId]!.rulesetData ?? {}),
        raceId: firstRaceId,
        deityId: 'test_sun_god',
        feats: [firstFeatId]
      }
    };

    const refIndex = buildReferenceIndex(doc);
    const raceUsages = queryUsages(refIndex, 'race', firstRaceId);
    expect(raceUsages.some((u) => u.sourcePath === `/entities/${targetEntityId}/rulesetData/raceId`)).toBe(true);

    const deityUsages = queryUsages(refIndex, 'deity', 'test_sun_god');
    expect(deityUsages.some((u) => u.sourcePath === `/entities/${targetEntityId}/rulesetData/deityId`)).toBe(true);

    const featUsages = queryUsages(refIndex, 'feat', firstFeatId);
    expect(featUsages.some((u) => u.sourcePath.startsWith(`/entities/${targetEntityId}/rulesetData/feats`))).toBe(true);
  });

  it('distinguishes nullable vs optional wrappers and guards z.ZodLazy against infinite recursion', () => {
    const nullableOnly = z.number().nullable();
    const unwrappedNullable = unwrapZodFieldSchema(nullableOnly);
    expect(unwrappedNullable.isNullable).toBe(true);
    expect(unwrappedNullable.isExplicitlyOptional).toBe(false);
    expect(unwrappedNullable.isOptional).toBe(true);

    const optionalOnly = z.number().optional();
    const unwrappedOptional = unwrapZodFieldSchema(optionalOnly);
    expect(unwrappedOptional.isNullable).toBe(false);
    expect(unwrappedOptional.isExplicitlyOptional).toBe(true);

    const nullableAndOptional = z.number().nullable().optional();
    const unwrappedBoth = unwrapZodFieldSchema(nullableAndOptional);
    expect(unwrappedBoth.isNullable).toBe(true);
    expect(unwrappedBoth.isExplicitlyOptional).toBe(true);

    // Self-referential ZodLazy must terminate cleanly in both unwrap and default-builder
    const lazyUnwrapped = unwrapZodFieldSchema(DnD35ModifierTagConditionSchema);
    expect(lazyUnwrapped.inner).toBeDefined();
    expect(() => buildDefaultValueForZodSchema(DnD35ModifierTagConditionSchema)).not.toThrow();

    const doc = loadCampaignFromDisk('dnd35e-crypt', { deepClone: true });
    const editor = new CampaignEditor(doc);
    try {
      const lazyHtml = renderToString(
        h(ZodFormRenderer, {
          controller: editor,
          schema: DnD35ModifierTagConditionSchema,
          value: { type: 'has_tag', tag: 'undead' },
          basePath: '/items/test/condition'
        })
      );
      expect(lazyHtml.length).toBeGreaterThan(0);
    } finally {
      editor.dispose();
    }
  });

  it('renders upgraded Compound Workbenches with [Ruleset] defaults, macroWorld tab, canonical Deity fields, and Additional Schema Fields fallback', () => {
    const doc = loadCampaignFromDisk('realms-of-shroudgarde', { deepClone: true });
    const editor = new CampaignEditor(doc);

    try {
      const settlementHtml = renderToString(h(SettlementWorkbench, { controller: editor }));
      expect(settlementHtml).toContain('Macro World');
      expect(settlementHtml).toContain('Settlement');

      const deityHtml = renderToString(h(DeityLawWorkbench, { controller: editor }));
      expect(deityHtml).toContain('Cleric Domains');
      expect(deityHtml).toContain('Allowed Alignments');
      expect(deityHtml).toContain('Favor Tier Boons');
      expect(deityHtml).toContain('Prayer Interventions');
      expect(deityHtml).toContain('Apostasy');
      expect(deityHtml).toContain('Divine Whisper Snippets');

      const npcHtml = renderToString(h(NpcWorkbench, { controller: editor }));
      expect(npcHtml).toContain('Ruleset Data');
      expect(npcHtml).toContain('Equipment Slots');
      expect(npcHtml).toContain('Husbandry Profile');
      expect(npcHtml).toContain('Additional Schema Fields');

      // Direct verification of WorkbenchAdditionalFieldsCard dynamic diff + auto-expand on validation error
      const extendedShape = {
        curatedField: z.string(),
        brandNewModField: z.string().describe('Brand New Mod Field')
      };
      const additionalHtml = renderToString(
        h(WorkbenchAdditionalFieldsCard, {
          controller: editor,
          shape: extendedShape,
          record: { curatedField: 'ok', brandNewModField: 'value' },
          basePath: '/test/rec',
          curatedKeys: new Set(['curatedField']),
          errors: [
            {
              path: '/test/rec/brandNewModField',
              message: 'Invalid mod field',
              severity: 'error'
            }
          ]
        })
      );
      expect(additionalHtml).toContain('data-workbench-additional="true"');
      expect(additionalHtml).toContain('Brand New Mod Field');
      expect(additionalHtml).toContain('1 set');
      expect(additionalHtml).toContain('1 issues');
      expect(additionalHtml).toMatch(/\sopen(?=[\s>])/);
    } finally {
      editor.dispose();
    }
  });

  it('preserves display labels for case-insensitive and array-backed systemContent collections', () => {
    const doc = loadCampaignFromDisk('dnd35e-crypt', { deepClone: true });
    const sysContent = (doc.systemContent ?? {}) as Record<string, unknown>;
    doc.systemContent = {
      ...sysContent,
      Invocations: {
        eldritch_spear: { id: 'eldritch_spear', name: 'Eldritch Spear' }
      },
      mysteries: [
        { id: 'black_candle', name: 'Black Candle' },
        { id: 'steel_shadows', label: 'Steel Shadows' }
      ]
    };

    const invOpts = formatSystemContentSelectOptions(doc, 'invocation');
    expect(invOpts).toEqual([{ value: 'eldritch_spear', label: 'Eldritch Spear (eldritch_spear) [INVOCATION]' }]);

    const mysteryOpts = formatSystemContentSelectOptions(doc, 'mystery');
    expect(mysteryOpts).toEqual([
      { value: 'black_candle', label: 'Black Candle (black_candle) [MYSTERY]' },
      { value: 'steel_shadows', label: 'Steel Shadows (steel_shadows) [MYSTERY]' }
    ]);
  });

  it('supports required nullable defaults, clearAsNull on maxDexBonus, and Set null / Remove null override on nonabilities', async () => {
    // 1. Required non-default ZodNullable emits null; ZodOptional is omitted
    const objSchema = z.object({
      maxDexBonus: z.number().nullable(),
      optionalNote: z.string().optional(),
      requiredNum: z.number()
    });
    const built = buildDefaultValueForZodSchema(objSchema) as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(built, 'maxDexBonus')).toBe(true);
    expect(built['maxDexBonus']).toBeNull();
    expect(Object.prototype.hasOwnProperty.call(built, 'optionalNote')).toBe(false);
    expect(built['requiredNum']).toBe(0);

    // 2. Interactive DOM verification of clearAsNull (maxDexBonus) and canSetNull (abilityScores.con)
    const { container, cleanup } = setupDomEnv();
    const doc = createBlankSlateCampaign('dnd35e', loadCampaignFromDisk('dnd35e-crypt').systemContent);
    doc.items['chain_shirt'] = {
      id: 'chain_shirt',
      name: 'Chain Shirt',
      glyph: '[',
      fg: '#cccccc',
      bg: '#000000',
      tags: ['armor'],
      armorStats: {
        armorBonus: 4,
        maxDexBonus: 4,
        armorCheckPenalty: -2,
        arcaneSpellFailure: 20,
        category: 'light'
      }
    } as CampaignCategorySchemas['items']['_output'];
    doc.entities['player'] = {
      ...doc.entities['player']!,
      rulesetData: { abilityScores: { str: 14 } }
    };
    const editor = new CampaignEditor(doc);

    try {
      // A. Required nullable maxDexBonus clears to null instead of deleting the key
      render(
        h(ZodFormRenderer, {
          controller: editor,
          schema: DnD35ArmorStatsSchema.shape.maxDexBonus,
          value: 4,
          basePath: '/items/chain_shirt/armorStats/maxDexBonus'
        }),
        container
      );
      const clearBtn = container.querySelector('button[title="Clear to null"]') as HTMLButtonElement | null;
      expect(clearBtn).not.toBeNull();
      clearBtn!.click();
      const updatedArmor = (editor.getDocument().items['chain_shirt'] as Record<string, unknown>)[
        'armorStats'
      ] as Record<string, unknown>;
      expect(Object.prototype.hasOwnProperty.call(updatedArmor, 'maxDexBonus')).toBe(true);
      expect(updatedArmor['maxDexBonus']).toBeNull();

      // B. Optional + nullable abilityScores.con: undefined -> Set null -> null -> Remove null override -> undefined
      const conSchema = RawAbilityScoresSchema.partial().shape.con;
      render(
        h(ZodFormRenderer, {
          controller: editor,
          schema: conSchema,
          value: undefined,
          basePath: '/entities/player/rulesetData/abilityScores/con'
        }),
        container
      );
      const setNullBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Set null')
      );
      expect(setNullBtn).toBeDefined();
      setNullBtn!.click();
      const afterNull = (editor.getDocument().entities['player']!.rulesetData as Record<string, unknown>)[
        'abilityScores'
      ] as Record<string, unknown>;
      expect(afterNull['con']).toBeNull();

      render(
        h(ZodFormRenderer, {
          controller: editor,
          schema: conSchema,
          value: null,
          basePath: '/entities/player/rulesetData/abilityScores/con'
        }),
        container
      );
      expect(container.textContent).toContain('(currently null)');
      const removeNullBtn = container.querySelector('button[title="Remove override"]') as HTMLButtonElement | null;
      expect(removeNullBtn).not.toBeNull();
      removeNullBtn!.click();
      const afterRemove = (editor.getDocument().entities['player']!.rulesetData as Record<string, unknown>)[
        'abilityScores'
      ] as Record<string, unknown>;
      expect(Object.prototype.hasOwnProperty.call(afterRemove, 'con')).toBe(false);
    } finally {
      editor.dispose();
      await cleanup();
    }
  });

  it('forwards depth caps through ZodUnionEditor and ZodRecordEditor and resolves Cartridge AST meta in quick fixes', () => {
    const doc = loadCampaignFromDisk('dnd35e-crypt', { deepClone: true });
    const firstItemId = Object.keys(doc.items)[0]!;
    doc.items[firstItemId] = {
      ...doc.items[firstItemId]!,
      weaponStats: {
        damageDice: '1d10',
        threatRange: 19,
        criticalMultiplier: 2,
        damageTypes: ['slashing'],
        category: 'exotic',
        handedness: 'one_handed',
        weightClass: 'medium',
        proficiencyEquivalentWeaponId: 'missing_bastard_sword'
      }
    } as CampaignCategorySchemas['items']['_output'];
    doc.entities['player'] = {
      ...doc.entities['player']!,
      rulesetData: {
        ...(doc.entities['player']!.rulesetData ?? {}),
        immunities: ['missing_fire_immunity']
      }
    };

    // Quick fixes resolve Cartridge-only zRef('item') and zTagArray() metadata via getCampaignSchemaMetaIndexForRuleset
    const weaponFixes = buildValidationQuickFixes(doc, {
      path: `/items/${firstItemId}/weaponStats/proficiencyEquivalentWeaponId`,
      message: 'Unknown item "missing_bastard_sword"',
      severity: 'error'
    });
    expect(weaponFixes.some((f) => f.label === 'Create item "missing_bastard_sword"')).toBe(true);

    const immunityFixes = buildValidationQuickFixes(doc, {
      path: '/entities/player/rulesetData/immunities/0',
      message: 'Unknown value "missing_fire_immunity"',
      severity: 'error'
    });
    expect(immunityFixes.some((f) => f.label === 'Register tag "missing_fire_immunity"')).toBe(true);

    // Depth cap triggers cleanly through both ZodUnionEditor and ZodRecordEditor
    const editor = new CampaignEditor(doc);
    try {
      const taggedUnion = z.discriminatedUnion('type', [
        z.object({ type: z.literal('has_tag'), tag: z.string() }),
        z.object({ type: z.literal('min_level'), level: z.number() })
      ]);
      const deepUnionHtml = renderToString(
        h(ZodUnionEditor, {
          controller: editor,
          schema: taggedUnion,
          value: { type: 'has_tag', tag: 'undead' },
          basePath: '/items/test/condition',
          label: 'Condition',
          isOptional: false,
          depth: 8
        })
      );
      expect(deepUnionHtml).toContain('maximum nesting depth reached');

      const recordSchema = z.record(z.string(), z.object({ nested: z.string() }));
      const deepRecordHtml = renderToString(
        h(ZodRecordEditor, {
          controller: editor,
          schema: recordSchema,
          value: { entry: { nested: 'val' } },
          basePath: '/items/test/map',
          label: 'Map',
          isOptional: false,
          depth: 8
        })
      );
      expect(deepRecordHtml).toContain('maximum nesting depth reached');
    } finally {
      editor.dispose();
    }
  });

  it('safely initializes absent optional campaign dictionaries via buildSafeCategoryEntryAddOps', () => {
    const blank = createBlankSlateCampaign('dnd35e', loadCampaignFromDisk('dnd35e-crypt').systemContent);
    delete (blank as Record<string, unknown>)['deities'];
    delete (blank as Record<string, unknown>)['demographicProfiles'];

    const deityRec = buildDefaultCampaignRecord('deities', 'solaris');
    const deityOps = buildSafeCategoryEntryAddOps(blank, 'deities', '/deities/solaris', deityRec);
    expect(deityOps).toHaveLength(2);
    const patched = applyPatch(blank, deityOps);
    expect(patched.deities?.['solaris']).toBeDefined();

    const editor = new CampaignEditor(blank);
    try {
      const demoRec = buildDefaultCampaignRecord('demographicProfiles', 'frontier_town');
      const demoOps = buildSafeCategoryEntryAddOps(
        editor.getDocument(),
        'demographicProfiles',
        '/demographicProfiles/frontier_town',
        demoRec
      );
      editor.applyOperations(demoOps);
      expect(editor.getDocument().demographicProfiles?.['frontier_town']).toBeDefined();
      editor.undo();
      expect(editor.getDocument().demographicProfiles).toBeUndefined();
    } finally {
      editor.dispose();
    }
  });

  it('enables Macro World config interactively in SettlementWorkbench and resets WorkbenchAdditionalFieldsCard across record switches', async () => {
    const { domWindow, container, cleanup } = setupDomEnv();
    const blank = createBlankSlateCampaign('dnd35e', loadCampaignFromDisk('dnd35e-crypt').systemContent);
    delete (blank.rules as Record<string, unknown>)['macroWorld'];
    const editor = new CampaignEditor(blank);

    try {
      // 1. SettlementWorkbench Macro World tab initialization flow
      render(h(SettlementWorkbench, { controller: editor }), container);
      const macroTab = Array.from(container.querySelectorAll('button[role="tab"]')).find((b) =>
        b.textContent?.includes('Macro World')
      ) as HTMLButtonElement | undefined;
      expect(macroTab).toBeDefined();
      macroTab!.click();
      await new Promise<void>((r) => setTimeout(r, 15));
      expect(container.textContent).toContain('Enable Macro World Config');

      const enableBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Enable Macro World Config')
      ) as HTMLButtonElement | undefined;
      expect(enableBtn).toBeDefined();
      enableBtn!.click();
      await new Promise<void>((r) => setTimeout(r, 15));
      expect(editor.getDocument().rules.macroWorld).toBeDefined();
      render(h(SettlementWorkbench, { controller: editor }), container);
      expect(container.textContent).toContain('World Defaults');
      expect(container.textContent).toContain('Authored Sites');

      // 2. WorkbenchAdditionalFieldsCard resets to collapsed when basePath switches, and allows user collapse with issues
      const testShape = {
        curated: z.string(),
        extraField: z.string().describe('Extra Field')
      };
      render(
        h(WorkbenchAdditionalFieldsCard, {
          controller: editor,
          shape: testShape,
          record: { curated: 'a', extraField: 'v1' },
          basePath: '/entities/npc_a',
          curatedKeys: new Set(['curated'])
        }),
        container
      );
      let details = container.querySelector('details[data-workbench-additional="true"]') as HTMLDetailsElement;
      expect(details.open).toBe(false);
      expect(container.querySelector('.ui-editor-workbench__additional-body') !== null).toBe(false);

      // Open on npc_a
      details.open = true;
      details.dispatchEvent(new domWindow.Event('toggle') as unknown as Event);
      await new Promise<void>((r) => setTimeout(r, 15));
      expect(container.querySelector('.ui-editor-workbench__additional-body') !== null).toBe(true);

      // Switch to npc_b -> immediately resets to collapsed and unmounts body
      render(
        h(WorkbenchAdditionalFieldsCard, {
          controller: editor,
          shape: testShape,
          record: { curated: 'b', extraField: 'v2' },
          basePath: '/entities/npc_b',
          curatedKeys: new Set(['curated'])
        }),
        container
      );
      details = container.querySelector('details[data-workbench-additional="true"]') as HTMLDetailsElement;
      expect(details.open).toBe(false);
      expect(container.querySelector('.ui-editor-workbench__additional-body') !== null).toBe(false);

      // Switch to npc_c with an issue -> auto-opens, then user can collapse without being forced back open
      const errors: ValidationError[] = [
        { path: '/entities/npc_c/extraField', message: 'Bad value', severity: 'error' }
      ];
      render(
        h(WorkbenchAdditionalFieldsCard, {
          controller: editor,
          shape: testShape,
          record: { curated: 'c', extraField: 'v3' },
          basePath: '/entities/npc_c',
          curatedKeys: new Set(['curated']),
          errors
        }),
        container
      );
      details = container.querySelector('details[data-workbench-additional="true"]') as HTMLDetailsElement;
      expect(details.open).toBe(true);
      details.open = false;
      details.dispatchEvent(new domWindow.Event('toggle') as unknown as Event);
      await new Promise<void>((r) => setTimeout(r, 15));
      expect(details.open).toBe(false);
      expect(container.querySelector('.ui-editor-workbench__additional-body') !== null).toBe(false);
    } finally {
      editor.dispose();
      await cleanup();
    }
  });
});
