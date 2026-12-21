import type { CampaignData } from '../types/campaign.types.ts';
import type { ValidationReport, ValidationError } from './validator/validator.types.ts';
import { runFuzzerBatch } from './simulation/narrative_fuzzer.ts';
import { validateReachability } from './validator/reachability.validator.ts';
import { validateQuests } from './validator/quest.validator.ts';
import { validateTriggers } from './validator/trigger.validator.ts';
import { validateTags } from './validator/tag.validator.ts';
import { validateReactions } from './validator/reaction.validator.ts';
import { validateItems } from './validator/item.validator.ts';
import { validateEncounters } from './validator/encounter.validator.ts';
import { validateAreas } from './validator/area.validator.ts';
import { validateDialogues } from './validator/dialogue.validator.ts';
import { validateEntities } from './validator/entity.validator.ts';
import { loadCampaign } from '../core/loader.ts';
import { isSupportedConsequenceActionType } from '../systems/trigger/consequence_executor.ts';
import { compileTrigger } from '../systems/trigger-composer.system.ts';
import type { GameState } from '../types/game-state.types.ts';
import { getRuleset } from '../rulesets/registry.ts';
import { normalizeSpritePackRef } from '../utils/sprite_pack.ts';
import { DEFAULT_THOUGHT_DEFINITIONS, DesignationValidationMode } from '../constants/personality.constants.ts';
import { DEFAULT_HOURS_PER_DAY } from '../constants/world_clock.constants.ts';
import { ComponentType } from '../types/components.types.ts';
import { resolveJobTypes } from '../systems/labor/job_registry.ts';
import {
  resolveMergedDemographicProfilesForCampaign,
  resolveMergedSettlementCategoriesForCampaign
} from '../systems/macro/settlement_registry.ts';
import { resolveNeedDefinitions } from '../systems/psychology/needs.system.ts';
import { isDeletableCampaignCategory } from '../utils/campaign_mod_merge.ts';
import { FarmingVerbEffectHandlerSchema, HusbandryVerbEffectHandlerSchema } from '../types/campaign/vocabularies.ts';
import { resolveCommandAuthorityDomains } from '../systems/companion_commands.system.ts';
import { resolveSettlementRoles } from '../systems/labor/settlement.system.ts';
import { resolveMergedDeitiesForCampaign } from '../systems/religion/deity_registry.ts';

const VALIDATOR_FUZZER_RUNS = 3;
const VALIDATOR_FUZZER_MAX_TURNS = 60;
const VALIDATOR_FUZZER_MAX_ACTOR_TURNS_PER_RUN = 400;

const KNOWN_COMPONENT_TYPE_MAP: Readonly<Record<ComponentType, true>> = {
  [ComponentType.Position]: true,
  [ComponentType.Renderable]: true,
  [ComponentType.Coating]: true,
  [ComponentType.Player]: true,
  [ComponentType.Actor]: true,
  [ComponentType.Interactable]: true,
  [ComponentType.GodMode]: true,
  [ComponentType.Fighter]: true,
  [ComponentType.AI]: true,
  [ComponentType.Item]: true,
  [ComponentType.Inventory]: true,
  [ComponentType.Equipment]: true,
  [ComponentType.StatusEffects]: true,
  [ComponentType.Faction]: true,
  [ComponentType.Hunger]: true,
  [ComponentType.Trap]: true,
  [ComponentType.Tags]: true,
  [ComponentType.Traits]: true,
  [ComponentType.Portal]: true,
  [ComponentType.EdgeTransition]: true,
  [ComponentType.Persistent]: true,
  [ComponentType.Memory]: true,
  [ComponentType.QuestLog]: true,
  [ComponentType.Template]: true,
  [ComponentType.Damage]: true,
  [ComponentType.Death]: true,
  [ComponentType.Scheme]: true,
  [ComponentType.Agreement]: true,
  [ComponentType.Clue]: true,
  [ComponentType.Lock]: true,
  [ComponentType.Field]: true,
  [ComponentType.Dialogue]: true,
  [ComponentType.Attitude]: true,
  [ComponentType.Identity]: true,
  [ComponentType.Chronicle]: true,
  [ComponentType.Shop]: true,
  [ComponentType.Services]: true,
  [ComponentType.Nemesis]: true,
  [ComponentType.InteractionScore]: true,
  [ComponentType.DirectorBudget]: true,
  [ComponentType.RulesetData]: true,
  [ComponentType.PropertyOverlay]: true,
  [ComponentType.ControllerLink]: true,
  [ComponentType.ResourcePool]: true,
  [ComponentType.TacticalDoctrine]: true,
  [ComponentType.Crossing]: true,
  [ComponentType.Breath]: true,
  [ComponentType.LightEmitter]: true,
  [ComponentType.Structural]: true,
  [ComponentType.Corpse]: true,
  [ComponentType.Religion]: true,
  [ComponentType.IdentityMask]: true,
  [ComponentType.Needs]: true,
  [ComponentType.LaborProfile]: true,
  [ComponentType.TacticalDeck]: true,
  [ComponentType.DelayedDamageBuffer]: true,
  [ComponentType.PointAllocation]: true,
  [ComponentType.InvariantTrack]: true,
  [ComponentType.Preferences]: true,
  [ComponentType.Schedule]: true,
  [ComponentType.SocialGraph]: true,
  [ComponentType.Husbandry]: true,
  [ComponentType.LifeCycle]: true,
  [ComponentType.Ambition]: true,
  [ComponentType.ItemLegacy]: true,
  [ComponentType.CohortOrigin]: true,
  [ComponentType.Wound]: true
};

const KNOWN_COMPONENT_TYPES: ReadonlySet<string> = new Set(Object.keys(KNOWN_COMPONENT_TYPE_MAP));

/**
 * Headless state-diffing runner to validate that a campaign's triggers
 * function correctly without requiring a full browser DOM.
 */
export async function runHeadlessSmokeTest(campaignId: string = 'default'): Promise<boolean> {
  console.log(`Starting headless smoke test for campaign: ${campaignId}`);
  try {
    const campaign = await loadCampaign(campaignId);
    const report = await validateCampaign(campaign);
    if (report.errors.length > 0) {
      console.error('❌ Smoke Test Failed: Validation errors found', report.errors);
      return false;
    }
    console.log('✅ Smoke Test Passed: Campaign validation clean.');
    return true;
  } catch (err) {
    console.error('❌ Smoke Test Exception:', err);
    return false;
  }
}

/** Optional flags controlling which deep checks run inside `validateCampaign`. */
export interface ValidateCampaignOptions {
  /** When `false`, skips the synchronous 500-turn narrative fuzzer batch (defaults to `true`). */
  readonly includeFuzzer?: boolean | undefined;
}

/**
 * Orchestrates all asynchronous deep validation checks for a campaign.
 * Returns a comprehensive report of all errors and warnings.
 *
 * @param campaign The campaign data to validate
 * @param options Optional validation flags (`includeFuzzer` defaults to `true`)
 * @returns A promise that resolves to the ValidationReport
 */
export async function validateCampaign(
  campaign: Readonly<CampaignData>,
  options?: ValidateCampaignOptions
): Promise<ValidationReport> {
  const errors: ValidationError[] = [];
  const warnings: ValidationError[] = [];

  function validateAIPersonalityModifiers(campaign: Readonly<CampaignData>): ValidationError[] {
    const errors: ValidationError[] = [];

    // If personality generation is missing or has no facets, we can't strictly validate facet names.
    const definedFacets = Object.values(campaign.personalityGeneration || {}).flatMap((t) => t.facets || []);
    const validFacets = new Set(definedFacets);
    const needDefs = resolveNeedDefinitions(campaign);

    for (const [profileId, profile] of Object.entries(campaign.ai)) {
      for (let i = 0; i < profile.behaviors.length; i++) {
        const behavior = profile.behaviors[i];
        if (!behavior) continue;
        if (validFacets.size > 0 && behavior.weightModifiers) {
          for (const facet of Object.keys(behavior.weightModifiers)) {
            if (!validFacets.has(facet)) {
              errors.push({
                path: `ai.${profileId}.behaviors[${i}].weightModifiers`,
                message: `AI profile references unknown personality facet: ${facet}`,
                severity: 'warning'
              });
            }
          }
        }
        if (behavior.considerations) {
          for (let j = 0; j < behavior.considerations.length; j++) {
            const c = behavior.considerations[j]!;
            if (c.needId && !needDefs[c.needId]) {
              errors.push({
                path: `ai.${profileId}.behaviors[${i}].considerations[${j}].needId`,
                message: `AI consideration references unknown needId "${c.needId}".`,
                severity: 'error'
              });
            }
            if (validFacets.size > 0 && c.facet && !validFacets.has(c.facet)) {
              errors.push({
                path: `ai.${profileId}.behaviors[${i}].considerations[${j}].facet`,
                message: `AI consideration references unknown personality facet "${c.facet}".`,
                severity: 'warning'
              });
            }
          }
        }
      }
    }
    return errors;
  }

  function validateTriggerTemplates(campaign: Readonly<CampaignData>): ValidationError[] {
    const errors: ValidationError[] = [];
    const templates = campaign.triggerTemplates || {};

    for (const [templateId, template] of Object.entries(templates)) {
      try {
        const vars = new Set<string>();
        const serialized = JSON.stringify(template);
        const regex = /\$[A-Z0-9_]+/g;
        let match;
        while ((match = regex.exec(serialized)) !== null) {
          vars.add(match[0]);
        }

        const bindings: Record<string, string | number | boolean> = {};
        vars.forEach((v) => {
          const upper = v.toUpperCase();
          if (
            upper.includes('BUDGET') ||
            upper.includes('COUNT') ||
            upper.includes('AMOUNT') ||
            upper.includes('XP') ||
            upper.includes('LEVEL') ||
            upper.includes('TURNS') ||
            upper.includes('HP') ||
            upper.includes('ATTACK') ||
            upper.includes('DEFENSE') ||
            upper.includes('X') ||
            upper.includes('Y') ||
            upper.includes('GAIN') ||
            upper.includes('VALUE') ||
            upper.includes('COST') ||
            upper.includes('DAMAGE') ||
            upper.includes('HEAL')
          ) {
            bindings[v] = 1;
          } else if (
            upper.startsWith('$IS_') ||
            upper.startsWith('$HAS_') ||
            upper.includes('_ENABLED') ||
            upper.includes('_ACTIVE') ||
            upper.includes('_SUCCESS')
          ) {
            bindings[v] = true;
          } else if (upper.includes('ITEM') && Object.keys(campaign.items).length > 0) {
            bindings[v] = Object.keys(campaign.items)[0]!;
          } else if (
            (upper.includes('ENTITY') || upper.includes('ACTOR') || upper.includes('NEMESIS')) &&
            Object.keys(campaign.entities).length > 0
          ) {
            bindings[v] = Object.keys(campaign.entities)[0]!;
          } else if (upper.includes('AREA') && Object.keys(campaign.areas).length > 0) {
            bindings[v] = Object.keys(campaign.areas)[0]!;
          } else if (upper.includes('FACTION') && Object.keys(campaign.factions).length > 0) {
            bindings[v] = Object.keys(campaign.factions)[0]!;
          } else if (upper.includes('EFFECT') && Object.keys(campaign.effects).length > 0) {
            bindings[v] = Object.keys(campaign.effects)[0]!;
          } else if (upper.includes('STATUS') && Object.keys(campaign.status).length > 0) {
            bindings[v] = Object.keys(campaign.status)[0]!;
          } else if (upper.includes('DIALOGUE') && Object.keys(campaign.dialogues).length > 0) {
            bindings[v] = Object.keys(campaign.dialogues)[0]!;
          } else {
            bindings[v] = 'mock_value';
          }
        });

        const dummyState = {
          campaign: {
            triggerTemplates: templates
          }
        } as unknown as GameState;

        const compiled = compileTrigger(templateId, bindings, dummyState, `${templateId}_mock_test`);

        for (const consequence of compiled.consequences) {
          if (consequence.type === 'apply_status' && consequence.statusId && !campaign.status[consequence.statusId]) {
            errors.push({
              path: `triggerTemplates.${templateId}`,
              message: `Template compiles to invalid 'apply_status' referencing non-existent status ID: '${consequence.statusId}'`,
              severity: 'error'
            });
          }
          if (consequence.type === 'apply_coating' && consequence.statusId && !campaign.status[consequence.statusId]) {
            errors.push({
              path: `triggerTemplates.${templateId}`,
              message: `Template compiles to invalid 'apply_coating' referencing non-existent status ID: '${consequence.statusId}'`,
              severity: 'error'
            });
          }
          if (
            consequence.type === 'spawn_entity' &&
            consequence.entityTemplateId &&
            !campaign.entities[consequence.entityTemplateId] &&
            !campaign.items[consequence.entityTemplateId]
          ) {
            errors.push({
              path: `triggerTemplates.${templateId}`,
              message: `Template compiles to invalid 'spawn_entity' referencing non-existent entity/item ID: '${consequence.entityTemplateId}'`,
              severity: 'error'
            });
          }
        }
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : String(err);
        errors.push({
          path: `triggerTemplates.${templateId}`,
          message: `Trigger Template failed compilation validation: ${errMsg}`,
          severity: 'error'
        });
      }
    }

    return errors;
  }

  // Run validators sequentially to keep CPU yielding predictable
  const reachabilityErrs = await validateReachability(campaign);
  const questErrs = await validateQuests(campaign);
  const triggerErrs = await validateTriggers(campaign);
  const tagErrs = await validateTags(campaign);
  const reactionErrs = await validateReactions(campaign);
  const itemErrs = await validateItems(campaign);
  const encounterErrs = validateEncounters(campaign);
  const areaErrs = await validateAreas(campaign);
  const dialogueErrs = await validateDialogues(campaign);
  const entityErrs = await validateEntities(campaign);
  const aiPersonalityErrs = validateAIPersonalityModifiers(campaign);
  const triggerTemplateErrs = validateTriggerTemplates(campaign);
  const themeSpritePackErrs = validateThemeSpritePacks(campaign);
  const lifeSimRegistryErrs = validateLifeSimRegistries(campaign);
  const rulesetErrs = getRuleset(campaign.manifest?.rulesetId).validateCampaignRuleset?.(campaign) ?? [];

  function validateLifeSimRegistries(target: Readonly<CampaignData>): ValidationError[] {
    const errs: ValidationError[] = [];
    const jobTypes = resolveJobTypes(target);
    const thoughtOverrides = target.rules.psychology?.thoughtDefinitions ?? {};
    const needDefs = resolveNeedDefinitions(target);
    const knownComponentTypes = KNOWN_COMPONENT_TYPES;

    const seenDesignationKinds = new Map<string, string>();
    for (const [jobId, jobDef] of Object.entries(jobTypes)) {
      for (const kind of jobDef.designationKinds) {
        const previousJobId = seenDesignationKinds.get(kind);
        if (previousJobId !== undefined && previousJobId !== jobId) {
          errs.push({
            path: `jobTypes.${jobId}.designationKinds`,
            message: `Job type "${jobId}" duplicates designationKind "${kind}" already claimed by "${previousJobId}".`,
            severity: 'error'
          });
        } else {
          seenDesignationKinds.set(kind, jobId);
        }
      }

      const rule = jobDef.validationRule;
      if (rule) {
        if (
          rule.mode === DesignationValidationMode.TileTagsAny &&
          (!rule.requiredTileTags || rule.requiredTileTags.length === 0)
        ) {
          errs.push({
            path: `jobTypes.${jobId}.validationRule.requiredTileTags`,
            message: `Job type "${jobId}" uses validation mode "${DesignationValidationMode.TileTagsAny}" without any requiredTileTags.`,
            severity: 'error'
          });
        }
        if (rule.mode === DesignationValidationMode.EntityComponent) {
          if (!rule.requiredComponent || !knownComponentTypes.has(rule.requiredComponent)) {
            errs.push({
              path: `jobTypes.${jobId}.validationRule.requiredComponent`,
              message: `Job type "${jobId}" uses validation mode "${DesignationValidationMode.EntityComponent}" with missing or unknown requiredComponent "${rule.requiredComponent ?? ''}".`,
              severity: 'error'
            });
          }
        }
      }
    }

    for (const [occId, occ] of Object.entries(target.occupations ?? {})) {
      if (!jobTypes[occ.primaryJobTypeId]) {
        errs.push({
          path: `occupations.${occId}.primaryJobTypeId`,
          message: `Occupation "${occId}" references unknown primaryJobTypeId "${occ.primaryJobTypeId}".`,
          severity: 'error'
        });
      }
      for (const secJobId of Object.keys(occ.secondaryJobPriorities ?? {})) {
        if (!jobTypes[secJobId]) {
          errs.push({
            path: `occupations.${occId}.secondaryJobPriorities.${secJobId}`,
            message: `Occupation "${occId}" references unknown secondary job type "${secJobId}".`,
            severity: 'error'
          });
        }
      }
      if (occ.defaultScheduleTemplateId && !target.schedules?.[occ.defaultScheduleTemplateId]) {
        errs.push({
          path: `occupations.${occId}.defaultScheduleTemplateId`,
          message: `Occupation "${occId}" references unknown defaultScheduleTemplateId "${occ.defaultScheduleTemplateId}".`,
          severity: 'error'
        });
      }
    }

    const hoursPerDay = target.rules.worldClock?.hoursPerDay ?? DEFAULT_HOURS_PER_DAY;
    const festivalIds = new Set((target.rules.calendarFestivals ?? []).map((f) => f.id));
    const hasTagRegistry = Object.keys(target.tagRegistry ?? {}).length > 0;
    for (const [scheduleId, scheduleTemplate] of Object.entries(target.schedules ?? {})) {
      scheduleTemplate.blocks.forEach((block, idx) => {
        if (block.startHour >= hoursPerDay || block.endHour > hoursPerDay) {
          errs.push({
            path: `schedules.${scheduleId}.blocks[${idx}]`,
            message: `Schedule "${scheduleId}" block[${idx}] hours [${block.startHour}, ${block.endHour}] exceed hoursPerDay (${hoursPerDay}).`,
            severity: 'error'
          });
        }
        if (block.everyHours !== undefined && block.everyHours > hoursPerDay) {
          errs.push({
            path: `schedules.${scheduleId}.blocks[${idx}].everyHours`,
            message: `Schedule "${scheduleId}" block[${idx}] everyHours (${block.everyHours}) exceeds hoursPerDay (${hoursPerDay}).`,
            severity: 'error'
          });
        }
        if (block.placeTag && hasTagRegistry && !target.tagRegistry[block.placeTag]) {
          errs.push({
            path: `schedules.${scheduleId}.blocks[${idx}].placeTag`,
            message: `Schedule "${scheduleId}" block[${idx}] references unregistered placeTag "${block.placeTag}".`,
            severity: 'warning'
          });
        }
        if (block.jobTypeId && !jobTypes[block.jobTypeId]) {
          errs.push({
            path: `schedules.${scheduleId}.blocks[${idx}].jobTypeId`,
            message: `Schedule "${scheduleId}" block[${idx}] references unknown jobTypeId "${block.jobTypeId}".`,
            severity: 'error'
          });
        }
        if (block.festivalIds) {
          for (const festId of block.festivalIds) {
            if (!festivalIds.has(festId)) {
              errs.push({
                path: `schedules.${scheduleId}.blocks[${idx}].festivalIds`,
                message: `Schedule "${scheduleId}" block[${idx}] references unknown festivalId "${festId}" not declared in rules.calendarFestivals.`,
                severity: 'warning'
              });
            }
          }
        }
      });
    }

    for (const [profileId, profile] of Object.entries(target.ai ?? {})) {
      profile.behaviors.forEach((behavior, bIdx) => {
        (behavior.considerations ?? []).forEach((cons, cIdx) => {
          if (cons.needId && !needDefs[cons.needId]) {
            errs.push({
              path: `ai.${profileId}.behaviors[${bIdx}].considerations[${cIdx}].needId`,
              message: `AI profile "${profileId}" consideration references unknown needId "${cons.needId}".`,
              severity: 'error'
            });
          }
          if (cons.placeTag && hasTagRegistry && !target.tagRegistry[cons.placeTag]) {
            errs.push({
              path: `ai.${profileId}.behaviors[${bIdx}].considerations[${cIdx}].placeTag`,
              message: `AI profile "${profileId}" consideration references unregistered placeTag "${cons.placeTag}".`,
              severity: 'warning'
            });
          }
        });
      });
    }

    for (const [needId, needDef] of Object.entries(needDefs)) {
      const pathPrefix = target.rules.psychology?.needDefinitions?.[needId]
        ? `rules.psychology.needDefinitions.${needId}`
        : `needDefinitions.${needId}`;
      for (let i = 0; i < needDef.thoughtTriggers.length; i++) {
        const trigger = needDef.thoughtTriggers[i]!;
        if (!DEFAULT_THOUGHT_DEFINITIONS[trigger.thoughtSlot] && !thoughtOverrides[trigger.thoughtSlot]) {
          errs.push({
            path: `${pathPrefix}.thoughtTriggers[${i}].thoughtSlot`,
            message: `Need "${needId}" references unknown thoughtSlot "${trigger.thoughtSlot}".`,
            severity: 'warning'
          });
        }
      }
    }

    for (const [poolId, pool] of Object.entries(target.preferencePools ?? {})) {
      if (pool.rollCountRange[0] > pool.rollCountRange[1]) {
        errs.push({
          path: `preferencePools.${poolId}.rollCountRange`,
          message: `Preference pool "${poolId}" has inverted rollCountRange [${pool.rollCountRange[0]}, ${pool.rollCountRange[1]}].`,
          severity: 'error'
        });
      }
      for (let i = 0; i < pool.rollCandidates.length; i++) {
        const candidate = pool.rollCandidates[i]!;
        if (candidate.weightRange && candidate.weightRange[0] > candidate.weightRange[1]) {
          errs.push({
            path: `preferencePools.${poolId}.rollCandidates[${i}].weightRange`,
            message: `Preference pool "${poolId}" candidate "${candidate.tag}" has inverted weightRange [${candidate.weightRange[0]}, ${candidate.weightRange[1]}].`,
            severity: 'error'
          });
        }
      }
    }

    const workRate = target.rules.workRate;
    if (
      workRate?.minMultiplier !== undefined &&
      workRate.maxMultiplier !== undefined &&
      workRate.minMultiplier > workRate.maxMultiplier
    ) {
      errs.push({
        path: 'rules.workRate',
        message: `rules.workRate.minMultiplier (${workRate.minMultiplier}) cannot exceed maxMultiplier (${workRate.maxMultiplier}).`,
        severity: 'error'
      });
    }

    return errs;
  }

  function validateThemeSpritePacks(target: Readonly<CampaignData>): ValidationError[] {
    const packErrors: ValidationError[] = [];
    const spritePacks = target.theme.spritePacks;
    if (!spritePacks || spritePacks.length === 0) return packErrors;

    const loaded = target.theme.loadedSpritePacks ?? {};
    for (let i = 0; i < spritePacks.length; i++) {
      const ref = normalizeSpritePackRef(spritePacks[i]!);
      const pack = loaded[ref.packId];
      if (!pack) {
        packErrors.push({
          path: `theme.spritePacks[${i}]`,
          message: `Sprite pack "${ref.packId}" is not loaded or does not exist in public/data/sprite_packs/.`,
          severity: 'error'
        });
        continue;
      }
      if (ref.includeSheets) {
        for (const sheetId of ref.includeSheets) {
          if (!pack.spriteSheets[sheetId]) {
            packErrors.push({
              path: `theme.spritePacks[${i}].includeSheets`,
              message: `Sprite pack "${ref.packId}" does not contain sheet "${sheetId}".`,
              severity: 'error'
            });
          }
        }
      }
    }
    return packErrors;
  }

  function validateLawProfiles(target: Readonly<CampaignData>): ValidationError[] {
    const lawErrs: ValidationError[] = [];
    for (const [profileId, profile] of Object.entries(target.lawProfiles ?? {})) {
      if (!(profile.factionId in target.factions)) {
        lawErrs.push({
          path: `lawProfiles.${profileId}.factionId`,
          message: `Law profile "${profileId}" references unknown factionId "${profile.factionId}".`,
          severity: 'error'
        });
      }
      for (let i = 0; i < profile.areaIds.length; i++) {
        const areaId = profile.areaIds[i]!;
        if (!(areaId in target.areas)) {
          lawErrs.push({
            path: `lawProfiles.${profileId}.areaIds[${i}]`,
            message: `Law profile "${profileId}" references unknown areaId "${areaId}".`,
            severity: 'error'
          });
        }
      }
    }
    return lawErrs;
  }

  function validateWithFuzzer(campaign: Readonly<CampaignData>): ValidationError[] {
    const fuzzerErrors: ValidationError[] = [];
    try {
      const report = runFuzzerBatch(campaign, {
        runs: VALIDATOR_FUZZER_RUNS,
        maxTurns: VALIDATOR_FUZZER_MAX_TURNS,
        maxActorTurnsPerRun: VALIDATOR_FUZZER_MAX_ACTOR_TURNS_PER_RUN,
        stopOnFirstError: true
      });
      for (const res of report.results) {
        if (res.error) {
          fuzzerErrors.push({
            path: `fuzzer.${res.error.type}`,
            message: `Fuzzer Seed ${res.seed} failed at Turn ${res.error.turn}: ${res.error.message}`,
            severity: 'error'
          });
        }
      }
    } catch (err) {
      fuzzerErrors.push({
        path: 'fuzzer.crash',
        message: `Fuzzer crashed during smoke test: ${err instanceof Error ? err.message : String(err)}`,
        severity: 'error'
      });
    }
    return fuzzerErrors;
  }

  function validateSettlementAndFarmingRegistries(campaign: Readonly<CampaignData>): ValidationError[] {
    const farmErrs: ValidationError[] = [];
    for (const [cropId, cropDef] of Object.entries(campaign.crops ?? {})) {
      if (!campaign.items[cropDef.seedItemId]) {
        farmErrs.push({
          path: `crops.${cropId}.seedItemId`,
          message: `Crop "${cropId}" references unknown seedItemId "${cropDef.seedItemId}".`,
          severity: 'error'
        });
      }
      if (!campaign.items[cropDef.harvestItemId]) {
        farmErrs.push({
          path: `crops.${cropId}.harvestItemId`,
          message: `Crop "${cropId}" references unknown harvestItemId "${cropDef.harvestItemId}".`,
          severity: 'error'
        });
      }
    }
    for (const [verbId, verbDef] of Object.entries(campaign.farmingVerbs ?? {})) {
      if (!FarmingVerbEffectHandlerSchema.safeParse(verbDef.effectHandler).success) {
        farmErrs.push({
          path: `farmingVerbs.${verbId}.effectHandler`,
          message: `Farming verb "${verbId}" declares unknown effectHandler "${String(verbDef.effectHandler)}".`,
          severity: 'error'
        });
      }
    }
    for (const [verbId, verbDef] of Object.entries(campaign.husbandryVerbs ?? {})) {
      if (!HusbandryVerbEffectHandlerSchema.safeParse(verbDef.effectHandler).success) {
        farmErrs.push({
          path: `husbandryVerbs.${verbId}.effectHandler`,
          message: `Husbandry verb "${verbId}" declares unknown effectHandler "${String(verbDef.effectHandler)}".`,
          severity: 'error'
        });
      }
      if (verbDef.yieldItemId && !campaign.items[verbDef.yieldItemId]) {
        farmErrs.push({
          path: `husbandryVerbs.${verbId}.yieldItemId`,
          message: `Husbandry verb "${verbId}" references unknown yieldItemId "${verbDef.yieldItemId}".`,
          severity: 'error'
        });
      }
    }
    const mergedCommandDomains = resolveCommandAuthorityDomains(campaign);
    (campaign.commandAuthorityRules ?? []).forEach((rule, idx) => {
      if (!mergedCommandDomains[rule.domain]) {
        farmErrs.push({
          path: `commandAuthorityRules[${idx}].domain`,
          message: `Command authority rule "${rule.id}" references unknown domain "${rule.domain}".`,
          severity: 'error'
        });
      }
    });
    const mergedSettlementRoles = resolveSettlementRoles(campaign);
    for (const [trigId, trigDef] of Object.entries(campaign.triggers ?? {})) {
      trigDef.consequences.forEach((cons, idx) => {
        if (cons.type === 'assign_settlement_role' && !mergedSettlementRoles[cons.role]) {
          farmErrs.push({
            path: `triggers.${trigId}.consequences[${idx}].role`,
            message: `Trigger "${trigId}" assign_settlement_role consequence references unknown settlement role "${cons.role}".`,
            severity: 'error'
          });
        }
      });
    }
    for (const [entityId, entityDef] of Object.entries(campaign.entities ?? {})) {
      const profile = entityDef.husbandryProfile;
      if (!profile) continue;
      for (let i = 0; i < profile.yields.length; i++) {
        const y = profile.yields[i];
        if (y && !campaign.items[y.itemId]) {
          farmErrs.push({
            path: `entities.${entityId}.husbandryProfile.yields[${i}].itemId`,
            message: `Entity "${entityId}" husbandry yield references unknown itemId "${y.itemId}".`,
            severity: 'error'
          });
        }
      }
    }

    const mergedCategories = resolveMergedSettlementCategoriesForCampaign(campaign);
    const mergedProfiles = resolveMergedDemographicProfilesForCampaign(campaign);
    const diceExprRegex = /^\s*(?:\d+|\d+d\d+(?:\s*[+-]\s*\d+)?)\s*$/i;

    for (const [catId, cat] of Object.entries(campaign.settlementCategories ?? {})) {
      if (cat.maxAdultPopulation < cat.minAdultPopulation) {
        farmErrs.push({
          path: `settlementCategories.${catId}.maxAdultPopulation`,
          message: `Settlement category "${catId}" maxAdultPopulation (${cat.maxAdultPopulation}) cannot be less than minAdultPopulation (${cat.minAdultPopulation}).`,
          severity: 'error'
        });
      }
    }

    const occupations = campaign.occupations ?? {};
    const hasOccupations = Object.keys(occupations).length > 0;
    for (const [profId, prof] of Object.entries(mergedProfiles)) {
      const isCampaignAuthored = campaign.demographicProfiles?.[profId] !== undefined;
      const pathRoot = isCampaignAuthored
        ? `demographicProfiles.${profId}`
        : `systemContent.demographicProfiles.${profId}`;
      for (const [classId, diceExpr] of Object.entries(prof.highestLevelNpcTable)) {
        if (!diceExprRegex.test(diceExpr)) {
          farmErrs.push({
            path: `${pathRoot}.highestLevelNpcTable.${classId}`,
            message: `Demographic profile "${profId}" uses invalid dice expression "${diceExpr}" for "${classId}".`,
            severity: 'error'
          });
        }
      }
      if (isCampaignAuthored && hasOccupations) {
        for (const occId of Object.keys(prof.occupationWeights)) {
          if (!occupations[occId]) {
            farmErrs.push({
              path: `${pathRoot}.occupationWeights.${occId}`,
              message: `Demographic profile "${profId}" references unknown occupation "${occId}".`,
              severity: 'warning'
            });
          }
        }
      }
      if (prof.cohortTemplateByOccupation) {
        for (const [occId, templateId] of Object.entries(prof.cohortTemplateByOccupation)) {
          const tpl = campaign.entities[templateId];
          if (!tpl) {
            farmErrs.push({
              path: `${pathRoot}.cohortTemplateByOccupation.${occId}`,
              message: `Demographic profile "${profId}" maps occupation "${occId}" to unknown entity template "${templateId}".`,
              severity: 'error'
            });
          } else if (tpl.isActor !== true || templateId === 'player') {
            farmErrs.push({
              path: `${pathRoot}.cohortTemplateByOccupation.${occId}`,
              message: `Demographic profile "${profId}" maps occupation "${occId}" to non-NPC actor template "${templateId}".`,
              severity: 'error'
            });
          }
        }
      }
      if (prof.fallbackTemplateId) {
        const fallbackTpl = campaign.entities[prof.fallbackTemplateId];
        if (!fallbackTpl) {
          farmErrs.push({
            path: `${pathRoot}.fallbackTemplateId`,
            message: `Demographic profile "${profId}" references unknown fallbackTemplateId "${prof.fallbackTemplateId}".`,
            severity: 'error'
          });
        } else if (fallbackTpl.isActor !== true || prof.fallbackTemplateId === 'player') {
          farmErrs.push({
            path: `${pathRoot}.fallbackTemplateId`,
            message: `Demographic profile "${profId}" fallbackTemplateId "${prof.fallbackTemplateId}" must be a non-player actor template.`,
            severity: 'error'
          });
        }
      }
    }

    for (const [areaId, areaDef] of Object.entries(campaign.areas ?? {})) {
      if (areaDef.settlementCategoryId && !mergedCategories[areaDef.settlementCategoryId]) {
        farmErrs.push({
          path: `areas.${areaId}.settlementCategoryId`,
          message: `Area "${areaId}" references unknown settlementCategoryId "${areaDef.settlementCategoryId}".`,
          severity: 'error'
        });
      }
      if (areaDef.demographicProfileId && !mergedProfiles[areaDef.demographicProfileId]) {
        farmErrs.push({
          path: `areas.${areaId}.demographicProfileId`,
          message: `Area "${areaId}" references unknown demographicProfileId "${areaDef.demographicProfileId}".`,
          severity: 'error'
        });
      }
    }

    const macroCfg = campaign.rules.macroWorld;
    if (macroCfg?.defaultSettlementCategoryId && !mergedCategories[macroCfg.defaultSettlementCategoryId]) {
      farmErrs.push({
        path: 'rules.macroWorld.defaultSettlementCategoryId',
        message: `macroWorld.defaultSettlementCategoryId "${macroCfg.defaultSettlementCategoryId}" does not resolve to any settlement category.`,
        severity: 'error'
      });
    }
    if (macroCfg?.defaultDemographicProfileId && !mergedProfiles[macroCfg.defaultDemographicProfileId]) {
      farmErrs.push({
        path: 'rules.macroWorld.defaultDemographicProfileId',
        message: `macroWorld.defaultDemographicProfileId "${macroCfg.defaultDemographicProfileId}" does not resolve to any demographic profile.`,
        severity: 'error'
      });
    }
    if (macroCfg?.wildEcologyRules && macroCfg.wildEcologyRules.length > 0) {
      const speciesIds = new Set(macroCfg.wildEcologyRules.map((r) => r.speciesId));
      macroCfg.wildEcologyRules.forEach((rule, idx) => {
        if (rule.trophicRole === 'predator' && rule.preySpeciesIds.length === 0) {
          farmErrs.push({
            path: `rules.macroWorld.wildEcologyRules[${idx}].preySpeciesIds`,
            message: `Predator wildEcologyRule "${rule.speciesId}" declares no preySpeciesIds.`,
            severity: 'warning'
          });
        }
        for (const preyId of rule.preySpeciesIds) {
          if (!speciesIds.has(preyId)) {
            farmErrs.push({
              path: `rules.macroWorld.wildEcologyRules[${idx}].preySpeciesIds`,
              message: `Wild ecology rule "${rule.speciesId}" references preySpeciesId "${preyId}" not present in wildEcologyRules.`,
              severity: 'warning'
            });
          }
        }
      });
    }

    if (macroCfg?.civilizedFactionIds) {
      macroCfg.civilizedFactionIds.forEach((fid, idx) => {
        if (!campaign.factions[fid]) {
          farmErrs.push({
            path: `rules.macroWorld.civilizedFactionIds[${idx}]`,
            message: `macroWorld.civilizedFactionIds references unknown faction "${fid}".`,
            severity: 'error'
          });
        }
      });
    }
    if (macroCfg?.authoredSites) {
      const seenAuthSiteIds = new Set<string>();
      macroCfg.authoredSites.forEach((site, idx) => {
        if (seenAuthSiteIds.has(site.siteId)) {
          farmErrs.push({
            path: `rules.macroWorld.authoredSites[${idx}].siteId`,
            message: `Duplicate authored siteId "${site.siteId}".`,
            severity: 'error'
          });
        }
        seenAuthSiteIds.add(site.siteId);
        if (!campaign.factions[site.factionId]) {
          farmErrs.push({
            path: `rules.macroWorld.authoredSites[${idx}].factionId`,
            message: `Authored site "${site.siteId}" references unknown factionId "${site.factionId}".`,
            severity: 'error'
          });
        }
        if (site.settlementCategoryId && !mergedCategories[site.settlementCategoryId]) {
          farmErrs.push({
            path: `rules.macroWorld.authoredSites[${idx}].settlementCategoryId`,
            message: `Authored site "${site.siteId}" references unknown settlementCategoryId "${site.settlementCategoryId}".`,
            severity: 'error'
          });
        }
        if (site.demographicProfileId && !mergedProfiles[site.demographicProfileId]) {
          farmErrs.push({
            path: `rules.macroWorld.authoredSites[${idx}].demographicProfileId`,
            message: `Authored site "${site.siteId}" references unknown demographicProfileId "${site.demographicProfileId}".`,
            severity: 'error'
          });
        }
      });
    }

    return farmErrs;
  }

  function validateManifestAndDeities(target: Readonly<CampaignData>): ValidationError[] {
    const errs: ValidationError[] = [];
    if (target.manifest.baseCampaignId && target.manifest.baseCampaignId === target.manifest.id) {
      errs.push({
        path: 'manifest.baseCampaignId',
        message: `Manifest "${target.manifest.id}" cannot set baseCampaignId to itself.`,
        severity: 'error'
      });
    }
    if (target.manifest.deletedRecords) {
      for (const categoryKey of Object.keys(target.manifest.deletedRecords)) {
        if (!isDeletableCampaignCategory(categoryKey)) {
          errs.push({
            path: `manifest.deletedRecords.${categoryKey}`,
            message: `Manifest deletedRecords references unknown or non-deletable CampaignData category "${categoryKey}".`,
            severity: 'error'
          });
        }
      }
    }
    for (const [deityId, deity] of Object.entries(target.deities ?? {})) {
      if (deity.avatarTemplateId && !target.entities[deity.avatarTemplateId]) {
        errs.push({
          path: `deities.${deityId}.avatarTemplateId`,
          message: `Deity "${deityId}" references unknown avatarTemplateId "${deity.avatarTemplateId}".`,
          severity: 'error'
        });
      }
      if (deity.favoredWeaponId && !target.items[deity.favoredWeaponId]) {
        errs.push({
          path: `deities.${deityId}.favoredWeaponId`,
          message: `Deity "${deityId}" references unknown favoredWeaponId "${deity.favoredWeaponId}".`,
          severity: 'error'
        });
      }
      const checkConsequenceList = (
        list: ReadonlyArray<{ readonly type?: unknown }> | undefined,
        pathPrefix: string
      ): void => {
        if (!list) return;
        list.forEach((cons, idx) => {
          const actionType = typeof cons?.type === 'string' ? cons.type : '';
          if (!actionType || !isSupportedConsequenceActionType(actionType)) {
            errs.push({
              path: `${pathPrefix}[${idx}]`,
              message: `Deity "${deityId}" declares unsupported consequence action type "${actionType || String(cons?.type)}".`,
              severity: 'error'
            });
          }
        });
      };
      if (deity.prayerInterventions) {
        checkConsequenceList(deity.prayerInterventions.favoredAid, `deities.${deityId}.prayerInterventions.favoredAid`);
        checkConsequenceList(deity.prayerInterventions.chosenAid, `deities.${deityId}.prayerInterventions.chosenAid`);
        checkConsequenceList(
          deity.prayerInterventions.anathemaRebuke,
          `deities.${deityId}.prayerInterventions.anathemaRebuke`
        );
      }
      if (deity.apostasyWrath) {
        checkConsequenceList(deity.apostasyWrath.consequences, `deities.${deityId}.apostasyWrath.consequences`);
      }
    }
    const legacyTenets = target.rules.religion?.deityTenets ?? {};
    for (const legacyDeityId of Object.keys(legacyTenets)) {
      if (target.deities?.[legacyDeityId]) {
        errs.push({
          path: `rules.religion.deityTenets.${legacyDeityId}`,
          message: `Duplicate deity declaration: "${legacyDeityId}" is declared in both campaign.deities and legacy rules.religion.deityTenets.`,
          severity: 'error'
        });
      } else {
        errs.push({
          path: `rules.religion.deityTenets.${legacyDeityId}`,
          message: `Deity "${legacyDeityId}" uses deprecated rules.religion.deityTenets; migrate to campaign.deities.`,
          severity: 'warning'
        });
      }
    }
    const mergedDeities = resolveMergedDeitiesForCampaign(target);
    const hasDeityRegistry = Object.keys(mergedDeities).length > 0;
    if (hasDeityRegistry) {
      for (const [endId, endDef] of Object.entries(target.endConditions ?? {})) {
        endDef.conditions.forEach((cond, idx) => {
          if (cond.type === 'deity_favor_threshold' && cond.deityId && !mergedDeities[cond.deityId]) {
            errs.push({
              path: `endConditions.${endId}.conditions[${idx}].deityId`,
              message: `End condition "${endId}" references unknown deityId "${cond.deityId}".`,
              severity: 'error'
            });
          }
        });
      }
      for (const [ambId, ambDef] of Object.entries(target.ambitions ?? {})) {
        ambDef.completionConditions.forEach((cond, idx) => {
          if (cond.type === 'deity_favor_threshold' && cond.deityId && !mergedDeities[cond.deityId]) {
            errs.push({
              path: `ambitions.${ambId}.completionConditions[${idx}].deityId`,
              message: `Ambition "${ambId}" references unknown deityId "${cond.deityId}".`,
              severity: 'error'
            });
          }
        });
      }
      for (const [entityId, tpl] of Object.entries(target.entities ?? {})) {
        const deityId = typeof tpl.rulesetData?.['deityId'] === 'string' ? tpl.rulesetData['deityId'] : undefined;
        if (deityId && !mergedDeities[deityId]) {
          errs.push({
            path: `entities.${entityId}.rulesetData.deityId`,
            message: `Entity "${entityId}" references unknown deityId "${deityId}".`,
            severity: 'error'
          });
        }
      }
    }
    return errs;
  }

  const lawProfileErrs = validateLawProfiles(campaign);
  const settlementFarmingErrs = validateSettlementAndFarmingRegistries(campaign);
  const manifestDeityErrs = validateManifestAndDeities(campaign);
  const fuzzerErrs = options?.includeFuzzer === false ? [] : validateWithFuzzer(campaign);

  const allErrs = [
    ...reachabilityErrs,
    ...questErrs,
    ...triggerErrs,
    ...tagErrs,
    ...reactionErrs,
    ...itemErrs,
    ...encounterErrs,
    ...areaErrs,
    ...dialogueErrs,
    ...entityErrs,
    ...aiPersonalityErrs,
    ...triggerTemplateErrs,
    ...themeSpritePackErrs,
    ...lifeSimRegistryErrs,
    ...lawProfileErrs,
    ...settlementFarmingErrs,
    ...manifestDeityErrs,
    ...rulesetErrs,
    ...fuzzerErrs
  ];

  for (const e of allErrs) {
    if (e.severity === 'error') {
      errors.push(e);
    } else {
      warnings.push(e);
    }
  }

  return { errors, warnings };
}
