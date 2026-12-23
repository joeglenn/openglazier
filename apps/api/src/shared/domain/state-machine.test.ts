import { describe, expect, it } from 'vitest';
import { DomainError, toProblemDetails } from '../errors.js';
import { IllegalTransitionError, transition, type Transitions } from './state-machine.js';

type Light = 'RED' | 'GREEN';
type LightEvent = 'go' | 'stop';
const LIGHT: Transitions<Light, LightEvent> = { RED: { go: 'GREEN' }, GREEN: { stop: 'RED' } };

describe('transition', () => {
  it('returns the target state', () => {
    expect(transition(LIGHT, 'RED', 'go')).toBe('GREEN');
    expect(transition(LIGHT, 'GREEN', 'stop')).toBe('RED');
  });

  it('throws a typed IllegalTransitionError for unlisted pairs', () => {
    expect(() => transition(LIGHT, 'RED', 'stop')).toThrow(IllegalTransitionError);
    try {
      transition(LIGHT, 'GREEN', 'go');
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(DomainError);
      expect(e).toMatchObject({ code: 'ILLEGAL_TRANSITION', from: 'GREEN', event: 'go' });
      expect((e as Error).message).toBe('Cannot go from GREEN');
    }
  });

  it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty'])(
    'treats the inherited key %j as an unknown event',
    (ev) => {
      expect(() => transition(LIGHT, 'RED', ev as LightEvent)).toThrow(IllegalTransitionError);
    },
  );

  it('treats an unknown state (e.g. a renamed DB status) as illegal, not a TypeError', () => {
    expect(() => transition(LIGHT, 'ARCHIVED' as Light, 'go')).toThrow(IllegalTransitionError);
    expect(() => transition(LIGHT, '__proto__' as Light, 'go')).toThrow(IllegalTransitionError);
    expect(toProblemDetails(new IllegalTransitionError('ARCHIVED', 'go'), 't').status).toBe(409);
  });

  it('maps to a 409 problem', () => {
    const problem = toProblemDetails(new IllegalTransitionError('RED', 'stop'), 't');
    expect(problem).toMatchObject({
      status: 409,
      code: 'ILLEGAL_TRANSITION',
      details: { from: 'RED', event: 'stop' },
    });
  });
});
