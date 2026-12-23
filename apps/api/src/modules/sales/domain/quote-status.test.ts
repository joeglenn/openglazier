import { describe, expect, it } from 'vitest';
import { IllegalTransitionError, transition } from '../../../shared/domain/state-machine.js';
import {
  QUOTE_EVENTS,
  QUOTE_FLOW,
  QUOTE_STATUSES,
  type QuoteEvent,
  type QuoteStatus,
} from './quote-status.js';

const ALLOWED: readonly [QuoteStatus, QuoteEvent, QuoteStatus][] = [
  ['DRAFT', 'send', 'SENT'],
  ['DRAFT', 'cancel', 'CANCELLED'],
  ['SENT', 'view', 'VIEWED'],
  ['SENT', 'accept', 'ACCEPTED'],
  ['SENT', 'lose', 'LOST'],
  ['SENT', 'expire', 'EXPIRED'],
  ['SENT', 'revise', 'DRAFT'],
  ['SENT', 'cancel', 'CANCELLED'],
  ['VIEWED', 'view', 'VIEWED'],
  ['VIEWED', 'accept', 'ACCEPTED'],
  ['VIEWED', 'lose', 'LOST'],
  ['VIEWED', 'expire', 'EXPIRED'],
  ['VIEWED', 'revise', 'DRAFT'],
  ['VIEWED', 'cancel', 'CANCELLED'],
  ['ACCEPTED', 'revise', 'DRAFT'],
  ['LOST', 'revise', 'DRAFT'],
  ['EXPIRED', 'revise', 'DRAFT'],
];

const allowedKey = new Set(ALLOWED.map(([from, ev]) => `${from}:${ev}`));
const forbidden = QUOTE_STATUSES.flatMap((from) =>
  QUOTE_EVENTS.filter((ev) => !allowedKey.has(`${from}:${ev}`)).map((ev) => [from, ev] as const),
);

describe('QUOTE_FLOW', () => {
  it('covers every status and event', () => {
    expect(Object.keys(QUOTE_FLOW).sort()).toEqual([...QUOTE_STATUSES].sort());
    expect(QUOTE_STATUSES).toHaveLength(7);
    expect(QUOTE_EVENTS).toHaveLength(7);
    expect(ALLOWED.length + forbidden.length).toBe(49);
  });

  it.each(ALLOWED)('%s --%s--> %s', (from, ev, to) => {
    expect(transition(QUOTE_FLOW, from, ev)).toBe(to);
  });

  it('lists no transitions beyond the expected table', () => {
    const actual = Object.entries(QUOTE_FLOW).flatMap(([from, events]) =>
      Object.entries(events).map(([ev, to]) => [from, ev, to]),
    );
    expect(actual).toHaveLength(ALLOWED.length);
  });

  it.each(forbidden)('%s --%s--> throws', (from, ev) => {
    expect(() => transition(QUOTE_FLOW, from, ev)).toThrow(IllegalTransitionError);
  });

  it('CANCELLED is terminal', () => {
    expect(QUOTE_FLOW.CANCELLED).toEqual({});
  });
});
