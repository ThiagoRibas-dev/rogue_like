/**
 * Built-in canonical interaction verb literals supported by the Console ApplyIntent pipeline.
 */
export type KnownVerb =
  | 'apply'
  | 'attack'
  | 'throw'
  | 'kick'
  | 'shove'
  | 'talk'
  | 'open'
  | 'close'
  | 'lock'
  | 'unlock'
  | 'search'
  | 'disarm'
  | 'feint'
  | 'heal'
  | 'dip'
  | 'zap'
  | 'ignite'
  | 'read'
  | 'eat'
  | 'drink'
  | 'impact'
  | 'barter'
  | 'buy'
  | 'sell'
  | 'appraise'
  | 'haggle'
  | 'intimidate'
  | 'persuade'
  | 'spare'
  | 'humiliate'
  | 'recruit'
  | 'brand'
  | 'ransom'
  | 'gift'
  | 'apologize'
  | 'argue'
  | 'command'
  | 'order_attack'
  | 'order_defend'
  | 'order_follow'
  | 'order_hold'
  | 'order_target'
  | 'order_harry'
  | 'charge'
  | 'harvest'
  | 'pray'
  | 'offer'
  | 'mine'
  | 'chop'
  | 'build'
  | 'craft'
  | 'till'
  | 'sow'
  | 'water'
  | 'tend'
  | 'harvest_crop'
  | 'clear_weed'
  | 'feed'
  | 'milk'
  | 'shear'
  | 'collect_egg'
  | 'decipher_script'
  | 'forgery'
  | 'gather_information'
  | 'work_profession'
  | 'sleight_of_hand'
  | 'forage_survival';

/**
 * Canonical interaction verb type supporting both built-in verbs and open data-driven campaign verbs.
 */
export type Verb = KnownVerb | (string & NonNullable<unknown>);

/**
 * Presentation category grouping for interaction verbs inside `VerbMenuPopover`.
 */
export type VerbCategory =
  'combat' | 'social' | 'companion' | 'worship' | 'world' | 'farming_husbandry' | 'craft_labor' | 'skills';

/**
 * Display-only metadata describing a verb's label, category group, and sort order.
 */
export interface VerbPresentation {
  readonly verb: Verb;
  readonly label: string;
  readonly category: VerbCategory;
  readonly order: number;
}

/**
 * Structural subset of campaign verb registries inspected for dynamic custom verb labels.
 */
export interface VerbLabelLookupSources {
  readonly farmingVerbs?: Readonly<Record<string, { readonly label?: string | undefined }>> | undefined;
  readonly husbandryVerbs?: Readonly<Record<string, { readonly label?: string | undefined }>> | undefined;
  readonly socialActions?:
    Readonly<Record<string, { readonly label?: string | undefined; readonly name?: string | undefined }>> | undefined;
}

/** Human-readable section titles for each {@link VerbCategory}. */
export const VERB_CATEGORY_LABELS: Readonly<Record<VerbCategory, string>> = {
  combat: 'Combat & Tactics',
  social: 'Social & Trade',
  companion: 'Companion Orders',
  worship: 'Worship & Faith',
  world: 'World & Items',
  farming_husbandry: 'Farming & Husbandry',
  craft_labor: 'Craft & Construction',
  skills: 'Skills & Fieldcraft'
};

/** Canonical display ordering of verb categories inside `VerbMenuPopover`. */
export const VERB_CATEGORY_ORDER: ReadonlyArray<VerbCategory> = [
  'combat',
  'social',
  'companion',
  'worship',
  'world',
  'farming_husbandry',
  'craft_labor',
  'skills'
];

const VERB_CATEGORY_RANK: Readonly<Record<VerbCategory, number>> = {
  combat: 0,
  social: 1,
  companion: 2,
  worship: 3,
  world: 4,
  farming_husbandry: 5,
  craft_labor: 6,
  skills: 7
};

const CUSTOM_VERB_DEFAULT_ORDER = 500;

/**
 * Canonical presentation metadata table for every built-in {@link KnownVerb}.
 * Purely presentational: zero reach, cost, or execution logic lives here.
 */
export const VERB_METADATA: Readonly<Record<KnownVerb, Omit<VerbPresentation, 'verb'>>> = {
  // World & Items
  apply: { label: 'Use / Apply', category: 'world', order: 10 },
  open: { label: 'Open', category: 'world', order: 20 },
  close: { label: 'Close', category: 'world', order: 21 },
  lock: { label: 'Lock', category: 'world', order: 22 },
  unlock: { label: 'Unlock', category: 'world', order: 23 },
  search: { label: 'Search', category: 'world', order: 30 },
  disarm: { label: 'Disarm Trap', category: 'world', order: 35 },
  read: { label: 'Read', category: 'world', order: 40 },
  eat: { label: 'Eat', category: 'world', order: 41 },
  drink: { label: 'Drink', category: 'world', order: 42 },
  ignite: { label: 'Ignite', category: 'world', order: 45 },
  dip: { label: 'Dip', category: 'world', order: 46 },
  zap: { label: 'Zap', category: 'world', order: 47 },
  harvest: { label: 'Harvest Remains', category: 'world', order: 50 },

  // Combat & Tactics
  attack: { label: 'Attack', category: 'combat', order: 10 },
  charge: { label: 'Charge', category: 'combat', order: 12 },
  throw: { label: 'Throw', category: 'combat', order: 15 },
  shove: { label: 'Shove', category: 'combat', order: 20 },
  kick: { label: 'Kick', category: 'combat', order: 22 },
  feint: { label: 'Feint', category: 'combat', order: 25 },
  impact: { label: 'Impact', category: 'combat', order: 30 },
  heal: { label: 'Heal', category: 'combat', order: 35 },

  // Social & Trade
  talk: { label: 'Talk', category: 'social', order: 10 },
  barter: { label: 'Barter', category: 'social', order: 15 },
  buy: { label: 'Buy', category: 'social', order: 16 },
  sell: { label: 'Sell', category: 'social', order: 17 },
  appraise: { label: 'Appraise', category: 'social', order: 18 },
  haggle: { label: 'Haggle', category: 'social', order: 19 },
  persuade: { label: 'Persuade', category: 'social', order: 25 },
  intimidate: { label: 'Intimidate', category: 'social', order: 26 },
  gift: { label: 'Give Gift', category: 'social', order: 30 },
  apologize: { label: 'Apologize', category: 'social', order: 32 },
  argue: { label: 'Argue', category: 'social', order: 34 },
  recruit: { label: 'Recruit', category: 'social', order: 40 },
  spare: { label: 'Spare', category: 'social', order: 45 },
  humiliate: { label: 'Humiliate', category: 'social', order: 46 },
  brand: { label: 'Brand', category: 'social', order: 47 },
  ransom: { label: 'Ransom', category: 'social', order: 48 },

  // Companion Orders
  command: { label: 'Command', category: 'companion', order: 10 },
  order_attack: { label: 'Order: Attack', category: 'companion', order: 15 },
  order_defend: { label: 'Order: Defend', category: 'companion', order: 16 },
  order_follow: { label: 'Order: Follow', category: 'companion', order: 17 },
  order_hold: { label: 'Order: Hold', category: 'companion', order: 18 },
  order_target: { label: 'Order: Focus Target', category: 'companion', order: 19 },
  order_harry: { label: 'Order: Harry Foe', category: 'companion', order: 20 },

  // Worship & Faith
  pray: { label: 'Pray', category: 'worship', order: 10 },
  offer: { label: 'Offer Sacrifice', category: 'worship', order: 15 },

  // Farming & Husbandry
  till: { label: 'Till Soil', category: 'farming_husbandry', order: 10 },
  sow: { label: 'Sow Seeds', category: 'farming_husbandry', order: 15 },
  water: { label: 'Water Crop', category: 'farming_husbandry', order: 20 },
  tend: { label: 'Tend Crop', category: 'farming_husbandry', order: 25 },
  clear_weed: { label: 'Clear Weeds', category: 'farming_husbandry', order: 30 },
  harvest_crop: { label: 'Harvest Crop', category: 'farming_husbandry', order: 35 },
  feed: { label: 'Feed Animal', category: 'farming_husbandry', order: 40 },
  milk: { label: 'Milk', category: 'farming_husbandry', order: 45 },
  shear: { label: 'Shear', category: 'farming_husbandry', order: 50 },
  collect_egg: { label: 'Collect Eggs', category: 'farming_husbandry', order: 55 },

  // Craft & Construction
  mine: { label: 'Mine', category: 'craft_labor', order: 10 },
  chop: { label: 'Chop', category: 'craft_labor', order: 15 },
  build: { label: 'Build', category: 'craft_labor', order: 20 },
  craft: { label: 'Craft', category: 'craft_labor', order: 25 },

  // Skills & Fieldcraft
  sleight_of_hand: { label: 'Sleight of Hand', category: 'skills', order: 10 },
  decipher_script: { label: 'Decipher Script', category: 'skills', order: 15 },
  forgery: { label: 'Forgery', category: 'skills', order: 20 },
  gather_information: { label: 'Gather Information', category: 'skills', order: 25 },
  work_profession: { label: 'Work Profession', category: 'skills', order: 30 },
  forage_survival: { label: 'Forage / Survival', category: 'skills', order: 35 }
};

/**
 * Read-only array of all built-in interaction verbs in the game engine.
 */
export const VERBS: ReadonlyArray<KnownVerb> = [
  'apply',
  'attack',
  'throw',
  'kick',
  'shove',
  'talk',
  'open',
  'close',
  'lock',
  'unlock',
  'search',
  'disarm',
  'feint',
  'heal',
  'dip',
  'zap',
  'ignite',
  'read',
  'eat',
  'drink',
  'impact',
  'barter',
  'buy',
  'sell',
  'appraise',
  'haggle',
  'intimidate',
  'persuade',
  'spare',
  'humiliate',
  'recruit',
  'brand',
  'ransom',
  'gift',
  'apologize',
  'argue',
  'command',
  'order_attack',
  'order_defend',
  'order_follow',
  'order_hold',
  'order_target',
  'order_harry',
  'charge',
  'harvest',
  'pray',
  'offer',
  'mine',
  'chop',
  'build',
  'craft',
  'till',
  'sow',
  'water',
  'tend',
  'harvest_crop',
  'clear_weed',
  'feed',
  'milk',
  'shear',
  'collect_egg',
  'decipher_script',
  'forgery',
  'gather_information',
  'work_profession',
  'sleight_of_hand',
  'forage_survival'
];

/**
 * Formats an arbitrary `snake_case` verb identifier into a clean Title Case display label.
 *
 * @param verb Raw verb ID string.
 * @returns Human-readable label (e.g. `"shear_alpaca"` -> `"Shear Alpaca"`).
 */
export function formatFallbackVerbLabel(verb: string): string {
  return verb
    .split('_')
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function isKnownVerb(verb: string): verb is KnownVerb {
  return Object.prototype.hasOwnProperty.call(VERB_METADATA, verb);
}

/**
 * Resolves display metadata (`label`, `category`, `order`) for any built-in or campaign-defined verb.
 * Campaign registry overrides (`farmingVerbs`, `husbandryVerbs`, `socialActions`) take precedence
 * for custom labels and categories so new JSON verbs require zero TypeScript edits.
 *
 * @param verb Built-in or custom campaign verb identifier.
 * @param sources Optional campaign registry lookup tables.
 * @returns Presentation descriptor for rendering and deterministic sorting.
 */
export function resolveVerbPresentation(verb: Verb, sources?: VerbLabelLookupSources): VerbPresentation {
  const key = String(verb);
  const farmingDef = sources?.farmingVerbs?.[key];
  if (farmingDef !== undefined) {
    const base = isKnownVerb(key) ? VERB_METADATA[key] : undefined;
    return {
      verb,
      label: farmingDef.label ?? base?.label ?? formatFallbackVerbLabel(key),
      category: 'farming_husbandry',
      order: base?.order ?? CUSTOM_VERB_DEFAULT_ORDER
    };
  }

  const husbandryDef = sources?.husbandryVerbs?.[key];
  if (husbandryDef !== undefined) {
    const base = isKnownVerb(key) ? VERB_METADATA[key] : undefined;
    return {
      verb,
      label: husbandryDef.label ?? base?.label ?? formatFallbackVerbLabel(key),
      category: 'farming_husbandry',
      order: base?.order ?? CUSTOM_VERB_DEFAULT_ORDER
    };
  }

  const socialDef = sources?.socialActions?.[key];
  if (socialDef !== undefined) {
    const base = isKnownVerb(key) ? VERB_METADATA[key] : undefined;
    return {
      verb,
      label: socialDef.label ?? socialDef.name ?? base?.label ?? formatFallbackVerbLabel(key),
      category: 'social',
      order: base?.order ?? CUSTOM_VERB_DEFAULT_ORDER
    };
  }

  if (isKnownVerb(key)) {
    return { verb, ...VERB_METADATA[key] };
  }

  return {
    verb,
    label: formatFallbackVerbLabel(key),
    category: 'world',
    order: CUSTOM_VERB_DEFAULT_ORDER
  };
}

/**
 * Sorts an array of verbs deterministically by category order, per-category display order, and label.
 * Keeps `VerbMenuPopover` numeric badges `[1]–[9]` and `handleVerbMenuKey` digit dispatch 100% aligned.
 *
 * @param verbs Unordered verb list.
 * @param sources Optional campaign registry lookup tables.
 * @returns New sorted array of verbs.
 */
export function sortVerbsForDisplay(verbs: ReadonlyArray<Verb>, sources?: VerbLabelLookupSources): Verb[] {
  return [...verbs].sort((a, b) => {
    const metaA = resolveVerbPresentation(a, sources);
    const metaB = resolveVerbPresentation(b, sources);
    const catDiff = VERB_CATEGORY_RANK[metaA.category] - VERB_CATEGORY_RANK[metaB.category];
    if (catDiff !== 0) return catDiff;
    if (metaA.order !== metaB.order) return metaA.order - metaB.order;
    return metaA.label.localeCompare(metaB.label);
  });
}
