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
