import type { RuleSet } from '../design-engine/rules.js';
import { ENTRANCE_DEFAULT_RULES } from './entrance/rules.js';
import { FLAT_DEFAULT_RULES } from './flat-glass/rules.js';
import { RAILING_DEFAULT_RULES } from './railing/rules.js';
import { SHOWER_DEFAULT_RULES } from './shower/rules.js';

/** The one active rule set for every designer; params are namespaced, so modules never collide. */
export const DESIGN_DEFAULT_RULES: RuleSet = {
  ...SHOWER_DEFAULT_RULES,
  params: {
    ...SHOWER_DEFAULT_RULES.params,
    ...FLAT_DEFAULT_RULES.params,
    ...ENTRANCE_DEFAULT_RULES.params,
    ...RAILING_DEFAULT_RULES.params,
  },
};
