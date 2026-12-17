import type { CampaignData } from '../../types/campaign.types.ts';
import type { ValidationError } from './validator.types.ts';

function isValidItemEffectRef(
  effectId: string,
  campaignEffects: Readonly<Record<string, unknown>>,
  sysSpells: Readonly<Record<string, unknown>> | undefined,
  item?: { readonly id?: string; readonly specialAttacks?: ReadonlyArray<{ readonly id?: string }> },
  sysItems?: Readonly<Record<string, { readonly specialAttacks?: ReadonlyArray<{ readonly id?: string }> }>>
): boolean {
  if (effectId.startsWith('spell:')) {
    return Boolean(sysSpells?.[effectId.slice('spell:'.length)]);
  }
  if (effectId.startsWith('item_special:')) {
    const sa = item?.specialAttacks ?? (item?.id !== undefined ? sysItems?.[item.id]?.specialAttacks : undefined);
    const expectedId = effectId.slice('item_special:'.length);
    return Boolean(sa && (sa.some((u) => u.id === expectedId) || (item?.id === expectedId && sa.length > 0)));
  }
  return Boolean(campaignEffects[effectId]);
}

/**
 * Validates Item definitions in the campaign.
 * Specifically checks that key/unique items cannot be thrown and silently destroyed.
 */
export async function validateItems(campaign: Readonly<CampaignData>): Promise<ValidationError[]> {
  const errors: ValidationError[] = [];
  const sysContent = campaign.systemContent as Record<string, unknown> | undefined;
  const sysSpells = sysContent?.['spells'] as Record<string, unknown> | undefined;
  const sysItems = sysContent?.['items'] as
    Record<string, { readonly specialAttacks?: ReadonlyArray<{ readonly id?: string }> }> | undefined;

  for (const item of Object.values(campaign.items)) {
    const isKeyItem = item.tags?.includes('key_item') || item.tags?.includes('unique');

    if (isKeyItem && item.throwable?.destroyOnImpact) {
      errors.push({
        severity: 'error',
        message: `Item "${item.id}" is a unique or key item but has throwable.destroyOnImpact set to true. This could soft-lock the campaign.`,
        path: `items.${item.id}.throwable.destroyOnImpact`
      });
    }

    if (
      item.consumable?.effectId &&
      !isValidItemEffectRef(item.consumable.effectId, campaign.effects, sysSpells, item, sysItems)
    ) {
      errors.push({
        severity: 'error',
        message: `Item "${item.id}" references non-existent consumable effectId "${item.consumable.effectId}".`,
        path: `items.${item.id}.consumable.effectId`
      });
    }

    if (item.zappable?.effectId && !isValidItemEffectRef(item.zappable.effectId, campaign.effects, sysSpells)) {
      errors.push({
        severity: 'error',
        message: `Item "${item.id}" references non-existent zappable effectId "${item.zappable.effectId}".`,
        path: `items.${item.id}.zappable.effectId`
      });
    }

    if (item.coating?.statusId && !campaign.status[item.coating.statusId]) {
      errors.push({
        severity: 'error',
        message: `Item "${item.id}" references non-existent coating statusId "${item.coating.statusId}".`,
        path: `items.${item.id}.coating.statusId`
      });
    }

    if (item.zappable?.spellId && sysSpells && !sysSpells[item.zappable.spellId]) {
      errors.push({
        severity: 'error',
        message: `Item "${item.id}" references non-existent zappable spellId "${item.zappable.spellId}".`,
        path: `items.${item.id}.zappable.spellId`
      });
    }
  }

  return errors;
}
