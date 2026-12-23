import { withDefaults, type RuleSet } from '../design-engine/rules.js';
import { ENTRANCE_DEFAULT_RULES } from './entrance/rules.js';
import { FLAT_DEFAULT_RULES } from './flat-glass/rules.js';
import { RAILING_DEFAULT_RULES } from './railing/rules.js';
import { SHOWER_DEFAULT_RULES, SHOWER_RULES_V1 } from './shower/rules.js';

const designRules = (shower: RuleSet): RuleSet => ({
  ...shower,
  params: {
    ...shower.params,
    ...FLAT_DEFAULT_RULES.params,
    ...ENTRANCE_DEFAULT_RULES.params,
    ...RAILING_DEFAULT_RULES.params,
  },
});

/** The one active rule set for every designer; params are namespaced, so modules never collide. */
export const DESIGN_DEFAULT_RULES: RuleSet = designRules(SHOWER_DEFAULT_RULES);

const BY_VERSION: ReadonlyMap<number, RuleSet> = new Map([
  [1, designRules(SHOWER_RULES_V1)],
  [DESIGN_DEFAULT_RULES.version, DESIGN_DEFAULT_RULES],
]);

/** A stored rules snapshot with whatever rows and params it predates, at its own version's values. */
export const upgradeRules = (stored: RuleSet): RuleSet =>
  withDefaults(stored, BY_VERSION.get(stored.version) ?? DESIGN_DEFAULT_RULES);
