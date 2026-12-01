import { DEFAULT_HOURS_PER_DAY } from '../../constants/world_clock.constants.ts';
import { resolveJobTypes } from '../../systems/labor/job_registry.ts';
import type { CampaignData } from '../../types/campaign.types.ts';
import type { ValidationError } from './validator.types.ts';

/**
 * Validates Entity definitions in the campaign.
 * Checks for referential integrity in shop inventories and configurations.
 */
export async function validateEntities(campaign: Readonly<CampaignData>): Promise<ValidationError[]> {
  const errors: ValidationError[] = [];
  const validJobTypes = resolveJobTypes(campaign);

  for (const [entityId, entity] of Object.entries(campaign.entities)) {
    if (entity.shop) {
      const shop = entity.shop;
      if (shop.inventory) {
        shop.inventory.forEach((itemId, idx) => {
          if (!campaign.items[itemId]) {
            errors.push({
              severity: 'error',
              message: `Entity template "${entityId}" has shop inventory referencing unknown item: "${itemId}"`,
              path: `entities.${entityId}.shop.inventory[${idx}]`,
              fixSuggestion: `Add "${itemId}" to items.json or select a valid item from the dropdown.`
            });
          }
        });
      }

      if (shop.markupMultiplier < 0) {
        errors.push({
          severity: 'error',
          message: `Entity template "${entityId}" has shop markupMultiplier < 0: ${shop.markupMultiplier}`,
          path: `entities.${entityId}.shop.markupMultiplier`,
          fixSuggestion: 'Change markupMultiplier to a positive number (e.g., 1.5 for a 50% markup).'
        });
      }
    }

    if (entity.defaultEquipment) {
      entity.defaultEquipment.forEach((entry, idx) => {
        if (!campaign.items[entry.itemId]) {
          errors.push({
            severity: 'error',
            message: `Entity template "${entityId}" defaultEquipment references unknown item: "${entry.itemId}"`,
            path: `entities.${entityId}.defaultEquipment[${idx}].itemId`,
            fixSuggestion: `Define "${entry.itemId}" in campaign items.json or system content items.`
          });
        }
      });
    }

    if (entity.lootDrops) {
      entity.lootDrops.forEach((drop, idx) => {
        if (!campaign.items[drop.itemId]) {
          errors.push({
            severity: 'error',
            message: `Entity template "${entityId}" lootDrops references unknown item: "${drop.itemId}"`,
            path: `entities.${entityId}.lootDrops[${idx}].itemId`,
            fixSuggestion: `Define "${drop.itemId}" in campaign items.json or system content items.`
          });
        }
        if (drop.maxCount < drop.minCount) {
          errors.push({
            severity: 'error',
            message: `Entity template "${entityId}" lootDrops[${idx}] has maxCount < minCount.`,
            path: `entities.${entityId}.lootDrops[${idx}].maxCount`,
            fixSuggestion: 'Set maxCount >= minCount.'
          });
        }
      });
    }

    if (entity.currencyDrop) {
      if (entity.currencyDrop.maxAmount < entity.currencyDrop.minAmount) {
        errors.push({
          severity: 'error',
          message: `Entity template "${entityId}" currencyDrop has maxAmount < minAmount.`,
          path: `entities.${entityId}.currencyDrop.maxAmount`,
          fixSuggestion: 'Set maxAmount >= minAmount.'
        });
      }
      const currencyCfg = campaign.rules.currency;
      if (currencyCfg && !currencyCfg.denominations.some((d) => d.id === entity.currencyDrop!.denominationId)) {
        errors.push({
          severity: 'error',
          message: `Entity template "${entityId}" currencyDrop references unknown denomination: "${entity.currencyDrop.denominationId}"`,
          path: `entities.${entityId}.currencyDrop.denominationId`,
          fixSuggestion: 'Use one of the denominations declared in campaign rules.currency.denominations.'
        });
      }
    }

    if (entity.occupationId && !campaign.occupations[entity.occupationId]) {
      errors.push({
        severity: 'error',
        message: `Entity template "${entityId}" references unknown occupationId: "${entity.occupationId}"`,
        path: `entities.${entityId}.occupationId`,
        fixSuggestion: `Define "${entity.occupationId}" in occupations.json.`
      });
    }

    if (entity.preferencePoolId && !campaign.preferencePools[entity.preferencePoolId]) {
      errors.push({
        severity: 'error',
        message: `Entity template "${entityId}" references unknown preferencePoolId: "${entity.preferencePoolId}"`,
        path: `entities.${entityId}.preferencePoolId`,
        fixSuggestion: `Define "${entity.preferencePoolId}" in preference_pools.json.`
      });
    }

    if (entity.primaryJobTypeId && !validJobTypes[entity.primaryJobTypeId]) {
      errors.push({
        severity: 'error',
        message: `Entity template "${entityId}" references unknown primaryJobTypeId: "${entity.primaryJobTypeId}"`,
        path: `entities.${entityId}.primaryJobTypeId`,
        fixSuggestion: `Define "${entity.primaryJobTypeId}" in job_types.json or use a built-in job type.`
      });
    }

    if (entity.laborPriorities) {
      for (const jobId of Object.keys(entity.laborPriorities)) {
        if (!validJobTypes[jobId]) {
          errors.push({
            severity: 'error',
            message: `Entity template "${entityId}" laborPriorities references unknown jobType: "${jobId}"`,
            path: `entities.${entityId}.laborPriorities.${jobId}`,
            fixSuggestion: `Define "${jobId}" in job_types.json or use a valid job type ID.`
          });
        }
      }
    }

    if (entity.scheduleId && !campaign.schedules[entity.scheduleId]) {
      errors.push({
        severity: 'error',
        message: `Entity template "${entityId}" references unknown scheduleId: "${entity.scheduleId}"`,
        path: `entities.${entityId}.scheduleId`,
        fixSuggestion: `Define "${entity.scheduleId}" in schedules.json.`
      });
    }

    if (entity.scheduleOverrides) {
      const hoursPerDay = campaign.rules.worldClock?.hoursPerDay ?? DEFAULT_HOURS_PER_DAY;
      const festivalIds = new Set((campaign.rules.calendarFestivals ?? []).map((f) => f.id));
      const hasTagRegistry = Object.keys(campaign.tagRegistry ?? {}).length > 0;
      entity.scheduleOverrides.forEach((block, idx) => {
        if (block.startHour >= hoursPerDay || block.endHour > hoursPerDay) {
          errors.push({
            severity: 'error',
            message: `Entity template "${entityId}" scheduleOverrides[${idx}] hours [${block.startHour}, ${block.endHour}] exceed hoursPerDay (${hoursPerDay}).`,
            path: `entities.${entityId}.scheduleOverrides[${idx}]`,
            fixSuggestion: `Keep startHour < ${hoursPerDay} and endHour <= ${hoursPerDay}.`
          });
        }
        if (block.everyHours !== undefined && block.everyHours > hoursPerDay) {
          errors.push({
            severity: 'error',
            message: `Entity template "${entityId}" scheduleOverrides[${idx}] everyHours (${block.everyHours}) exceeds hoursPerDay (${hoursPerDay}).`,
            path: `entities.${entityId}.scheduleOverrides[${idx}].everyHours`,
            fixSuggestion: `Keep everyHours <= ${hoursPerDay}.`
          });
        }
        if (block.placeTag && hasTagRegistry && !campaign.tagRegistry[block.placeTag]) {
          errors.push({
            severity: 'warning',
            message: `Entity template "${entityId}" scheduleOverrides[${idx}] references unregistered placeTag "${block.placeTag}".`,
            path: `entities.${entityId}.scheduleOverrides[${idx}].placeTag`
          });
        }
        if (block.jobTypeId && !validJobTypes[block.jobTypeId]) {
          errors.push({
            severity: 'error',
            message: `Entity template "${entityId}" scheduleOverrides[${idx}] references unknown jobTypeId: "${block.jobTypeId}"`,
            path: `entities.${entityId}.scheduleOverrides[${idx}].jobTypeId`,
            fixSuggestion: `Define "${block.jobTypeId}" in job_types.json or omit jobTypeId.`
          });
        }
        if (block.festivalIds) {
          for (const festId of block.festivalIds) {
            if (!festivalIds.has(festId)) {
              errors.push({
                severity: 'warning',
                message: `Entity template "${entityId}" scheduleOverrides[${idx}] references unknown festivalId "${festId}" not in rules.calendarFestivals.`,
                path: `entities.${entityId}.scheduleOverrides[${idx}].festivalIds`
              });
            }
          }
        }
      });
    }
  }

  return errors;
}
