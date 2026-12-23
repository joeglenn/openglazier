// SYNTHETIC hand-built inputs for the railing tests. TODO(real-data): the owner's past jobs.
import type { z } from 'zod';
import type { RuleSet } from '../../design-engine/rules.js';
import { RAILING_DEFAULT_RULES } from './rules.js';
import { RailingInput } from './schema.js';
import { RAILING_TEMPLATES } from './templates.js';

export const IN = 8128;
export const MM = 320;
export const R = RAILING_DEFAULT_RULES;

export const m = (valueTicks: number, accuracy: 'accurate' | 'approximate' = 'accurate') => ({
  valueTicks,
  accuracy,
});

export const railing = (i: z.input<typeof RailingInput>): RailingInput => RailingInput.parse(i);

const template = (id: string): RailingInput => {
  const t = RAILING_TEMPLATES.find((x) => x.id === id);
  if (!t) throw new Error(`no template ${id}`);
  return t.input;
};

/** The hand-calculated cases are the templates (templates.ts). */
export const DECK_2_CORNERS = template('deck-2-corners');
export const STAIR_LANDING = template('stair-landing');
export const POOL_FENCE_GATE = template('pool-fence-gate');
export const DECK_STANDOFF = template('deck-standoff');
export const DECK_POSTS = template('deck-posts');

export const withParams = (params: Record<string, number>): RuleSet => ({
  ...R,
  params: { ...R.params, ...params },
});

export const withoutParam = (key: string): RuleSet => ({
  ...R,
  params: Object.fromEntries(Object.entries(R.params).filter(([k]) => k !== key)),
});
